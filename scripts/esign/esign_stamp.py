"""Sella un PDF firmado desde el portal de clientes (motor derivado de ~/jobs/agency-agreement-en/sign_agreement.py).

seal(src, signers, envelope, title) -> (pdf_bytes, cert_code)
  - iniciales de cada firmante abajo a la derecha de las páginas 1..n-1
  - firma completa de cada firmante abajo del todo en la página n (+ nombre y hora UTC)
  - Envelope ID en el pie de cada página
  - página final "SIGNATURE CERTIFICATE": Envelope ID, título, nº de páginas, SHA-256 del original,
    código de verificación y un evento por firmante (email, hora, IP, SHA-256 visto, consentimiento)
signers: [{name, email, signed_at (texto UTC), ip, seen_sha256, consent, initials_png: bytes, signature_png: bytes}]
Al final aplica una firma digital PAdES (X.509, pyhanko) del certificado de Unreal Studio e-Sign, que sella el
documento entero: cualquier cambio posterior invalida la firma (pdfsig / pyhanko validate lo detectan).
Certificado: $ESIGN_CERT_DIR (por defecto ~/.config/unreal-esign: signer.p12 + p12.pass), nunca en el repo.
"""
import hashlib, io, os
import pymupdf
from pyhanko.sign import signers as phs, fields as phf
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter

CERT_DIR = os.path.expanduser(os.environ.get("ESIGN_CERT_DIR", "~/.config/unreal-esign"))

GREY = (0.45, 0.45, 0.45)
INI_W, INI_H, MARGIN = 62, 30, 36      # caja de iniciales (pt)
SIG_W, SIG_H, SIG_GAP, SIG_ROW = 160, 48, 16, 28   # caja de firma (pt); SIG_ROW = hueco para nombre+hora bajo la caja


def cert_code(src_sha: str, envelope: str) -> str:
    return src_sha[:4].upper() + "-" + envelope.replace("-", "")[:4].upper() + "-" + src_sha[-4:].upper()


def initials_rect(page, i):
    """Caja de iniciales del firmante i (0..), de derecha a izquierda, sobre el pie."""
    W, H = page.rect.width, page.rect.height
    x1 = W - MARGIN - i * (INI_W + 8)
    return pymupdf.Rect(x1 - INI_W, H - 26 - INI_H, x1, H - 26)


def signature_rect(page, i):
    """Caja de firma del firmante i, de izquierda a derecha abajo del todo de la última página; si no caben en
    el ancho, salta a otra fila por encima (misma cuenta en ClientSignSection.tsx)."""
    W, H = page.rect.width, page.rect.height
    per_row = max(1, int((W - 2 * MARGIN + SIG_GAP) // (SIG_W + SIG_GAP)))
    row, col = divmod(i, per_row)
    x0, y1 = MARGIN + col * (SIG_W + SIG_GAP), H - 40 - row * (SIG_H + SIG_ROW)
    return pymupdf.Rect(x0, y1 - SIG_H, x0 + SIG_W, y1)


def seal(src: bytes, signers: list, envelope: str, title: str, pending: list = ()):
    """pending = nombres de titulares que aún no han firmado → certificado «IN PROGRESS (n of total)»."""
    if not signers:
        raise ValueError("no signers")
    sha_in = hashlib.sha256(src).hexdigest()
    for s in signers:
        if s["seen_sha256"] != sha_in:
            raise ValueError(f"{s['email']} signed a different file")
    code = cert_code(sha_in, envelope)
    d = pymupdf.open(stream=src, filetype="pdf")
    n = len(d)
    for pno, pg in enumerate(d):
        pg.insert_text(pymupdf.Point(MARGIN, pg.rect.height - 12), f"Envelope ID: {envelope}", fontsize=5.5, fontname="helv", color=GREY)
        last = pno == n - 1
        for i, s in enumerate(signers):
            if not last:
                r = initials_rect(pg, i)
                pg.insert_image(r, stream=s["initials_png"], keep_proportion=True)
                pg.draw_line(r.bl, r.br, color=GREY, width=0.4)
            else:
                r = signature_rect(pg, i)
                pg.insert_image(r, stream=s["signature_png"], keep_proportion=True)
                pg.draw_line(r.bl, r.br, color=GREY, width=0.4)
                pg.insert_textbox(pymupdf.Rect(r.x0, r.y1 + 1, r.x1, r.y1 + 24),
                                  f"{s['name']}\nSigned electronically · {s['signed_at']}",
                                  fontsize=5.5, fontname="helv", color=(0.25, 0.25, 0.25))

    c = d.new_page(width=d[0].rect.width, height=d[0].rect.height)
    W = c.rect.width
    c.insert_text((48, 70), "SIGNATURE CERTIFICATE" + (" - IN PROGRESS" if pending else ""), fontsize=16, fontname="hebo")
    c.draw_line((48, 80), (W - 48, 80), color=(0, 0, 0), width=0.6)
    rows = [("Envelope ID", envelope), ("Document", title), ("Pages (excl. certificate)", str(n)),
            ("Document SHA-256 (original)", sha_in), ("Verification code", code),
            ("Status", f"{len(signers)} of {len(signers) + len(pending)} signed · awaiting: {', '.join(pending)}" if pending
             else f"Completed · signed by all {len(signers)} signer(s)")]
    y = 110
    for k, v in rows:
        c.insert_text((48, y), k, fontsize=8.5, fontname="hebo")
        c.insert_textbox(pymupdf.Rect(220, y - 9, W - 48, y + 22), v, fontsize=8.5, fontname="helv")
        y += 30
    c.insert_text((48, y + 10), "SIGNING EVENTS", fontsize=11, fontname="hebo")
    y += 36
    for s in signers:
        c.insert_text((48, y), s["name"], fontsize=9, fontname="hebo")
        c.insert_text((48, y + 13), s["email"], fontsize=8.5, fontname="helv")
        c.insert_text((48, y + 26), f"Initialled pages 1-{n - 1} and signed page {n} electronically · {s['signed_at']}" if n > 1
                      else f"Signed electronically · {s['signed_at']}", fontsize=8.5, fontname="helv")
        c.insert_text((48, y + 39), f"IP {s.get('ip') or '-'} · document viewed SHA-256 {s['seen_sha256'][:16]}...", fontsize=7.5, fontname="helv", color=GREY)
        c.insert_image(pymupdf.Rect(W - 48 - 110, y - 8, W - 48, y + 34), stream=s["signature_png"], keep_proportion=True)
        c.draw_line((48, y + 48), (W - 48, y + 48), color=(0.8, 0.8, 0.8), width=0.4)
        y += 62
    consent = signers[0].get("consent") or ""
    c.insert_textbox(pymupdf.Rect(48, y + 10, W - 48, y + 120),
                     (f"Consent accepted by each signer: \"{consent}\"\n\n" if consent else "") +
                     "This certificate records the electronic signature of the document identified above through the "
                     "Unreal Studio client portal, after each signer logged in with their own account. The SHA-256 "
                     "fingerprint identifies the exact original file every signer viewed; any later change produces a different fingerprint.",
                     fontsize=7.5, fontname="helv", color=(0.3, 0.3, 0.3))
    d.set_metadata({"title": title, "subject": f"Envelope {envelope}", "producer": "Unreal Studio e-sign"})
    d.del_xml_metadata()
    return pades_sign(d.tobytes(garbage=3, deflate=True), envelope, code), code


def pades_sign(pdf: bytes, envelope: str, code: str) -> bytes:
    """Firma digital PAdES-B-B (SHA-256) invisible sobre todo el documento con el certificado de Unreal Studio."""
    pw = open(os.path.join(CERT_DIR, "p12.pass")).read().strip().encode()
    signer = phs.SimpleSigner.load_pkcs12(os.path.join(CERT_DIR, "signer.p12"), passphrase=pw)
    if signer is None:
        raise RuntimeError(f"cannot load signing certificate from {CERT_DIR}")
    meta = phs.PdfSignatureMetadata(field_name="UnrealStudioESign", md_algorithm="sha256",
                                    subfilter=phf.SigSeedSubFilter.PADES,
                                    reason=f"Envelope {envelope} · verification code {code}",
                                    location="Unreal Studio client portal")
    out = io.BytesIO()
    phs.PdfSigner(meta, signer).sign_pdf(IncrementalPdfFileWriter(io.BytesIO(pdf)), output=out)
    return out.getvalue()

"""Self-check del sellado. Ejecutar: ~/jobs/client-esign/venv/bin/python scripts/esign/test_esign_stamp.py
Crea un PDF de 4 páginas, lo sella con 2 firmantes y comprueba: iniciales en 1..n-1 (2 imágenes/página),
firma en la n (2 imágenes), Envelope ID en cada pie, página de certificado con envelope, SHA-256 y código,
y que un firmante que vio otro fichero hace fallar el sellado."""
import hashlib, os, sys, uuid
import pymupdf
sys.path.insert(0, os.path.dirname(__file__))
from esign_stamp import seal, cert_code


def png(text):
    d = pymupdf.open(); p = d.new_page(width=120, height=50)
    p.insert_text((10, 32), text, fontsize=22, fontname="tiro")
    return p.get_pixmap(alpha=True).tobytes("png")


src_doc = pymupdf.open()
for i in range(4):
    src_doc.new_page().insert_text((72, 100), f"Contract page {i + 1}", fontsize=14)
src = src_doc.tobytes()
sha = hashlib.sha256(src).hexdigest()
env = str(uuid.uuid4()).upper()
signers = [dict(name=n, email=e, signed_at="2026-12-15 10:00:00 UTC", ip="203.0.113.7", seen_sha256=sha,
                consent="I agree to sign electronically.", initials_png=png(n[:2]), signature_png=png(n))
           for n, e in [("Test Holder", "a@test.local"), ("Second Holder", "b@test.local")]]

out, code = seal(src, signers, env, "Test contract")
d = pymupdf.open(stream=out, filetype="pdf")
assert len(d) == 5, len(d)
for i in range(3):
    assert len(d[i].get_images()) == 2, (i, d[i].get_images())
    assert f"Envelope ID: {env}" in d[i].get_text()
assert len(d[3].get_images()) == 2 and "Signed electronically" in d[3].get_text()
assert "Test Holder" in d[3].get_text() and "Second Holder" in d[3].get_text()
cert = d[4].get_text()
for needle in ("SIGNATURE CERTIFICATE", env, sha, code, "a@test.local", "b@test.local", "Initialled pages 1-3 and signed page 4"):
    assert needle in cert, needle
assert code == cert_code(sha, env)

# firma digital PAdES: válida e íntegra con pyhanko, y rota si se toca un byte
import io
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko_certvalidator import ValidationContext
from esign_stamp import CERT_DIR
from asn1crypto import pem, x509
ca = x509.Certificate.load(pem.unarmor(open(os.path.join(CERT_DIR, "ca.crt"), "rb").read())[2])
sigs = PdfFileReader(io.BytesIO(out)).embedded_signatures
assert len(sigs) == 1, sigs
st = validate_pdf_signature(sigs[0], ValidationContext(trust_roots=[ca]))
assert st.intact and st.valid and st.trusted and st.coverage.name == "ENTIRE_FILE", st.pretty_print_details()
assert b"Producer" in out and b"Unreal Studio e-sign" in out
tampered = out.replace(b"Unreal Studio e-sign", b"Unreal Studio e-SIGN", 1)  # 1 byte del contenido firmado
assert validate_pdf_signature(PdfFileReader(io.BytesIO(tampered)).embedded_signatures[0], ValidationContext(trust_roots=[ca])).intact is False

bad = [dict(signers[0], seen_sha256="0" * 64)]
try:
    seal(src, bad, env, "x"); raise SystemExit("FAIL: tampered hash accepted")
except ValueError:
    pass

one = pymupdf.open(); one.new_page(); one_src = one.tobytes()
s1 = dict(signers[0], seen_sha256=hashlib.sha256(one_src).hexdigest())
o1, _ = seal(one_src, [s1], env, "One page")
d1 = pymupdf.open(stream=o1, filetype="pdf")
assert len(d1) == 2 and len(d1[0].get_images()) == 1  # 1 página: solo firma, sin iniciales

print(f"OK esign_stamp: 4p+cert, initials p1-3 x2 signers, signature p4, envelope {env[:8]}, code {code}, "
      f"PAdES valid+trusted, signed sha256 {hashlib.sha256(out).hexdigest()[:12]}…, tamper rejected, 1-page ok")

from esign_names import classify
for name, want in [("Contrato compraventa Villa 3.pdf", ("contract", 0)), ("Annex 2 - Payment schedule.pdf", ("annex", 2)),
                   ("Anexo nº 1 planos.pdf", ("annex", 1)), ("Lampiran.pdf", ("annex", 0)), ("Contract SIGNED.pdf", None),
                   ("Kwitansi DP.pdf", None), ("floorplan.pdf", None), ("PPJB Unit 4.pdf", ("contract", 0))]:
    assert classify(name) == want, (name, classify(name), want)
print("OK classify: 8 Drive file names")

# 6 titulares (caso real): las 6 firmas dentro de la página y sin solaparse (antes la 4ª salía en x=596 de 595)
six = [dict(signers[0], name=f"Holder {k}", email=f"h{k}@test.local", signature_png=png(f"Sig{k}")) for k in range(6)]
last = pymupdf.open(stream=seal(src, six, env, "Six")[0], filetype="pdf")[3]
boxes = [pymupdf.Rect(x["bbox"]) for x in last.get_image_info()]
assert len(boxes) == 6, boxes
for b in boxes:
    assert last.rect.contains(b), (b, last.rect)
assert all(not (a & b).get_area() for i, a in enumerate(boxes) for b in boxes[i + 1:]), boxes
print("6 signers: all signatures on page")

# Parcial (1 de 2, falta María): certificado «IN PROGRESS» con quién falta; completo dice «Completed»
part = pymupdf.open(stream=seal(src, signers[:1], env, "Partial", pending=["Maria Test"])[0], filetype="pdf")
pc = part[4].get_text()
assert "IN PROGRESS" in pc and "1 of 2 signed" in pc and "Maria Test" in pc, pc
assert len(part[0].get_images()) == 1 and "Second Holder" not in part[3].get_text()  # solo la firma de quien firmó
assert "Completed" in cert and "IN PROGRESS" not in cert
print("OK partial seal: IN PROGRESS 1 of 2 + awaiting name; complete says Completed")

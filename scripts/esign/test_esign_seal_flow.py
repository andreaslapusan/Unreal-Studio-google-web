"""Self-check de seal_pending() por titular, sin red (Andreas TG24073: cada copropietario firma por separado).
  1 de 2 firmó → PDF parcial «(1 of 2)» en storage + Drive, el doc SIGUE 'ready' para el otro titular, no 'signed'.
  2 de 2 ('sealing') → «(complete)», status 'signed'.  Un parcial que falla no bloquea (no pasa a 'failed').
Ejecutar: ~/jobs/client-esign/venv/bin/python scripts/esign/test_esign_seal_flow.py"""
import urllib.parse
import hashlib, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import esign_worker as w

SRC = b"%PDF-source"
SHA = hashlib.sha256(SRC).hexdigest()
TS = "2026-12-15T18:00:00+00:00"
EV = lambda email, name: dict(signer_email=email, signer_name=name, ip="1.2.3.4", seen_sha256=SHA, consent_text="ok",
                              signed_at="2026-12-15T18:00:00+00:00", initials_path="i.png", signature_path="s.png")


def run(doc, events, seal_fails=False):
    patches, uploads, drive, notes, sealed = [], [], [], [], []

    def rest(method, path, body=None, prefer=None):
        if method == "GET" and path.startswith("client_sign_docs"):
            return [doc]
        if method == "GET" and path.startswith("client_sign_events"):
            return events
        if method == "GET" and path.startswith("client_projects"):
            return [dict(drive_folder_url="https://drive.google.com/drive/folders/FOLDER123456")]
        if path == "rpc/sign_required_emails":
            return ["maria@test.local", "pepe@test.local"]
        if path == "rpc/esign_holder_name":
            return {"maria@test.local": "María", "pepe@test.local": "Pepe"}[body["p_email"]]
        if method == "PATCH":
            patches.append((path, body)); return None
        raise AssertionError((method, path))

    def seal(src, signers, env, label, pending=()):
        if seal_fails:
            raise RuntimeError("boom")
        sealed.append(([s["email"] for s in signers], list(pending)))
        return b"%PDF-sealed", "CODE"

    w.rest, w.seal = rest, seal
    w.get_obj = lambda p: SRC
    w.put_obj = lambda p, data, ct: uploads.append(p)
    w.drive_put = lambda folder, name, pdf, doc_id: drive.append((folder, name))
    w.notify = lambda title, body, eid, sev="info": notes.append((title, sev))
    w.seal_pending()
    return patches, uploads, drive, notes, sealed


base = dict(id="doc1", client_project_id="cp1", kind="contract", seq=0, title="Contract Casa 10",
            source_path="cp1/doc1/source.pdf", source_sha256=SHA, seal_requested_at=TS)

# 1) Pepe firmó, María no → parcial
p, up, dr, no, se = run(dict(base, status="ready"), [EV("pepe@test.local", "Pepe")])
assert se == [(["pepe@test.local"], ["María"])], se
assert up == ["cp1/doc1/partial-1.pdf"], up
assert dr == [("FOLDER123456", "Contract Casa 10 - signed (1 of 2).pdf")], dr
assert not any(b and b.get("status") == "signed" for _, b in p), p                     # NO completo
assert any("status=eq.ready" in path and b["signed_count"] == 1 for path, b in p), p      # sigue 'ready' para María
assert any("seal_requested_at=eq." in path and b == {"seal_requested_at": None} for path, b in p), p
print("OK partial: 1 of 2 → partial-1.pdf + Drive '(1 of 2)', stays ready, not signed")

# 2) Ya firmaron los dos ('sealing') → completo
p, up, dr, no, se = run(dict(base, status="sealing"), [EV("pepe@test.local", "Pepe"), EV("maria@test.local", "María")])
assert se == [(["pepe@test.local", "maria@test.local"], [])], se
assert up == ["cp1/doc1/signed.pdf"], up
assert dr == [("FOLDER123456", "Contract Casa 10 - signed (complete).pdf")], dr
done = [b for path, b in p if "status=eq.sealing" in path]
assert done and done[0]["status"] == "signed" and done[0]["signed_count"] == 2, p
print("OK complete: 2 of 2 → signed.pdf + Drive '(complete)', status signed")

# 3) Un parcial que falla NO pasa a 'failed' (María tiene que poder firmar igual)
p, up, dr, no, se = run(dict(base, status="ready"), [EV("pepe@test.local", "Pepe")], seal_fails=True)
assert not any(b.get("status") == "failed" for _, b in p), p
assert any(b.get("seal_requested_at", 1) is None for _, b in p) and any(sev == "error" for _, sev in no), (p, no)
print("OK partial failure: doc stays ready (not failed), admin notified")

# 4) Drive caído: el sellado se guarda igual y se avisa
def boom(*a): raise OSError("drive 403")
patches, notes2 = [], []
w.rest = lambda m, path, body=None, prefer=None: ([dict(base, status="sealing")] if path.startswith("client_sign_docs") and m == "GET"
    else [EV("pepe@test.local", "Pepe"), EV("maria@test.local", "María")] if path.startswith("client_sign_events")
    else [dict(drive_folder_url="https://drive.google.com/drive/folders/FOLDER123456")] if path.startswith("client_projects")
    else ["maria@test.local", "pepe@test.local"] if path == "rpc/sign_required_emails"
    else patches.append((path, body)))
w.seal = lambda *a, **k: (b"%PDF", "C")
w.drive_put = boom
w.notify = lambda title, body, eid, sev="info": notes2.append((title, sev))
w.seal_pending()
assert any(b and b.get("status") == "signed" for _, b in patches), patches
assert any("Drive" in t and s == "warning" for t, s in notes2), notes2
print("OK drive down: still signed in portal, admin warned")

assert w.drive_name("Annex 1 · Plans", 1, 2) == "Annex 1 · Plans - signed (1 of 2).pdf"
assert w.drive_name("Contract", 2, 2) == "Contract - signed (complete).pdf"
print("OK esign seal flow")

# Drive: solo se buscan/actualizan ficheros creados por el worker (appProperties), nunca uno de una persona
seen = []
def _gget(at, url):
    seen.append(urllib.parse.unquote(url)); raise RuntimeError("stop")
w.gget = _gget
try:
    w.drive_put_with("tok", "FOLDER", "Contract - signed (1 of 2).pdf", b"%PDF", "1226d846-fae9-4e46-a972-f8fdefcdd9dc")
except RuntimeError:
    pass
assert "appProperties has { key='esign_doc' and value='1226d846-fae9-4e46-a972-f8fdefcdd9dc' }" in seen[0], seen
print("OK drive only touches its own files")

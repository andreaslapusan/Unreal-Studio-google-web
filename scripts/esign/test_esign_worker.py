"""Self-check de detect() sin red: un fichero corrupto, un fallo de storage y un proyecto que revienta no frenan
al resto, la petición siempre se limpia y la fila sin PDF se borra.
Ejecutar: ~/jobs/client-esign/venv/bin/python scripts/esign/test_esign_worker.py"""
import os, sys
import pymupdf
sys.path.insert(0, os.path.dirname(__file__))
import esign_worker as w

good = pymupdf.open(); good.new_page(); GOOD = good.tobytes()
FILES = {"FOLDERcp1xxxx": [dict(id="f1", name="Contract Villa.pdf", mimeType="application/pdf"),        # corrupto
                 dict(id="f2", name="Annex 1 plans.pdf", mimeType="application/pdf"),          # bien
                 dict(id="f3", name="Annex 2 schedule.pdf", mimeType="application/pdf")]}      # storage 5xx
db, cleared, notes, deleted, n = [], [], [], [], [0]


def rest(method, path, body=None, prefer=None):
    if method == "GET" and path.startswith("client_projects"):
        return [dict(id="cp0", drive_folder_url="https://drive.google.com/drive/folders/BOOM0000000"),
                dict(id="cp1", drive_folder_url="https://drive.google.com/drive/folders/FOLDERcp1xxxx"),
                dict(id="cp2", drive_folder_url=None)]
    if method == "GET" and path.startswith("client_sign_docs"):
        if "cp0" in path:
            raise RuntimeError("supabase 503")
        return [dict(id="old", drive_file_id="fX", source_path=None, status="detected", seq=1, kind="annex")] if "cp1" in path else []
    if method == "POST":
        n[0] += 1; row = dict(body, id=f"r{n[0]}"); db.append(row); return [row]
    if method == "PATCH" and path.startswith("client_projects"):
        cleared.append(path.split("eq.")[1]); return None
    if method == "PATCH":
        next(r for r in db if r["id"] == path.split("eq.")[1])["source_path"] = body["source_path"]; return [{}]
    if method == "DELETE":
        deleted.append(path.split("eq.")[1]); return None
    raise AssertionError((method, path))


def put_obj(path, data, ctype):
    if any(r["id"] in path and r["drive_file_id"] == "f3" for r in db):
        raise OSError("storage 502")


w.rest, w.put_obj = rest, put_obj
w.drive_token = lambda tok: "at"
w.list_tree = lambda at, fid: FILES.get(fid, [])
w.gget = lambda at, url, raw=False: b"%PDF-garbage" if "/f1?" in url else GOOD
w.notify = lambda title, body, eid, sev="info": notes.append((eid, sev, body))
sealed = []
w.seal_pending = lambda: sealed.append(1)

w.detect()
assert sorted(cleared) == ["cp0", "cp1", "cp2"], cleared                      # siempre limpiado
assert "old" in deleted, deleted                                              # fila a medias de antes: fuera
ok = [r for r in db if r.get("source_path")]
assert [r["drive_file_id"] for r in ok] == ["f2"], ok                         # solo el bueno queda
assert any(r["drive_file_id"] == "f3" for r in db) and len(deleted) == 2       # fila de f3 borrada tras el 502
cp1 = [x for x in notes if x[0] == "cp1"][0]
assert cp1[1] == "warning" and "Contract Villa.pdf" in cp1[2] and "storage 502" in cp1[2], cp1
assert any(x[0] == "cp0" and x[1] == "error" for x in notes), notes
assert any(x[0] == "cp2" and "sin carpeta" in x[2] for x in notes), notes

# 'all': el sellado corre aunque detect reviente
w.detect = lambda: (_ for _ in ()).throw(RuntimeError("detect down"))
try:
    w.main("all")
except RuntimeError:
    pass
assert sealed == [1], sealed
print("OK esign_worker: corrupt PDF + storage 502 + broken project isolated, flags cleared, half rows removed, seal runs after detect crash")

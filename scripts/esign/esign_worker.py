"""Worker de firma electrónica del portal de clientes (cron cada 2 min, con flock).
  detect: client_projects con sign_detect_requested_at → lista su carpeta Drive (y subcarpetas, 2 niveles),
          identifica contrato y anexos por el nombre, copia el PDF al bucket privado client-contracts y crea
          filas client_sign_docs 'detected' (el admin las revisa y las marca 'ready').
  seal:   tras cada firma → PDF sellado parcial («1 of 2») en storage + Drive; 'sealing' (ya firmaron todos) →
          signed.pdf + «<doc> - signed (complete).pdf» en la carpeta Drive del cliente + status 'signed'.
Uso: ~/jobs/client-esign/venv/bin/python esign_worker.py [detect|seal|all]
Env: ~/.config/unreal_sr.env (SUPABASE_URL, SUPABASE_SERVICE_ROLE). Drive: token del bot y, si no, el de andreas.
Drive: lee la carpeta y solo AÑADE/actualiza los «- signed (…).pdf» (Andreas TG24073); nunca toca otros ficheros ni permisos."""
import datetime, hashlib, json, os, re, sys, urllib.parse, urllib.request
import pymupdf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from esign_stamp import seal
from esign_names import classify

ENV = dict(l.strip().split("=", 1) for l in open(os.path.expanduser("~/.config/unreal_sr.env")) if "=" in l and not l.startswith("#"))
SB, KEY = ENV["SUPABASE_URL"].strip('"').rstrip("/"), ENV["SUPABASE_SERVICE_ROLE"].strip('"')
H = {"apikey": KEY, "Authorization": f"Bearer {KEY}"}
BUCKET = "client-contracts"
TOKENS = ["~/.config/drive_bot_token.OLD-bot.json", "~/.config/drive_bot_token.json"]



def http(method, url, body=None, headers=None, raw=False):
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    h = {**H, **({"Content-Type": "application/json"} if not isinstance(body, (bytes, type(None))) else {}), **(headers or {})}
    with urllib.request.urlopen(urllib.request.Request(url, data=data, method=method, headers=h), timeout=60) as r:
        b = r.read()
        return b if raw else (json.loads(b) if b else None)


def rest(method, path, body=None, prefer="return=representation"):
    return http(method, f"{SB}/rest/v1/{path}", body, {"Prefer": prefer})


def put_obj(path, data, ctype):
    http("POST", f"{SB}/storage/v1/object/{BUCKET}/{path}", data, {"Content-Type": ctype, "x-upsert": "true"})


def get_obj(path):
    return http("GET", f"{SB}/storage/v1/object/{BUCKET}/{urllib.parse.quote(path)}", raw=True)


def notify(title, body, entity_id, severity="info"):
    try:
        rest("POST", "rpc/notify", {"p_type": "client_esign", "p_title": title, "p_body": body, "p_severity": severity,
                                    "p_entity_type": "client_sign_doc", "p_entity_id": str(entity_id), "p_actor_name": "e-sign",
                                    "p_actor_email": None, "p_metadata": {}})
    except Exception as e:  # el aviso no debe tumbar el sellado
        print("notify failed:", e, file=sys.stderr)


# ---------- Drive ----------
def drive_token(tok_file):
    c = json.load(open(os.path.expanduser(tok_file)))
    data = urllib.parse.urlencode({k: c[k] for k in ("client_id", "client_secret", "refresh_token")} | {"grant_type": "refresh_token"}).encode()
    return json.load(urllib.request.urlopen("https://oauth2.googleapis.com/token", data=data, timeout=25))["access_token"]


def gget(at, url, raw=False):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Authorization": f"Bearer {at}"}), timeout=120) as r:
        return r.read() if raw else json.load(r)


def list_tree(at, folder, depth=0):
    q = urllib.parse.quote(f"'{folder}' in parents and trashed=false")
    url = f"https://www.googleapis.com/drive/v3/files?q={q}&fields=files(id,name,mimeType)&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true"
    out = []
    for f in gget(at, url)["files"]:
        if f["mimeType"] == "application/vnd.google-apps.folder":
            if depth < 2:
                out += list_tree(at, f["id"], depth + 1)
        elif f["mimeType"] in ("application/pdf", "application/vnd.google-apps.document"):
            out.append(f)
    return out


def folder_id(url):
    m = re.search(r"/folders/([A-Za-z0-9_-]{10,})", url or "") or re.search(r"[?&]id=([A-Za-z0-9_-]{10,})", url or "")
    return m.group(1) if m else None


def detect():
    for cp in rest("GET", "client_projects?select=id,drive_folder_url&sign_detect_requested_at=not.is.null") or []:
        try:
            detect_project(cp)
        except Exception as e:  # un proyecto roto no frena a los demás ni al sellado
            notify("Firma: fallo al detectar documentos", f"client_project {cp['id']}: {e}"[:500], cp["id"], "error")
        finally:  # siempre se limpia la petición, si no el cron reintenta y falla cada 2 min
            try:
                rest("PATCH", f"client_projects?id=eq.{cp['id']}", {"sign_detect_requested_at": None}, prefer="return=minimal")
            except Exception as e:
                print("clear sign_detect_requested_at failed:", cp["id"], e, file=sys.stderr)


def detect_project(cp):
    fid, err, files, at = folder_id(cp["drive_folder_url"]), None, None, None
    for tok in TOKENS:
        try:
            at = drive_token(tok)
            files = list_tree(at, fid)
            break
        except Exception as e:
            err = f"{os.path.basename(tok)}: {e}"
    if not fid or files is None:
        notify("Firma: no pude leer la carpeta Drive", f"client_project {cp['id']}: {'sin carpeta' if not fid else err}", cp["id"], "warning")
        return
    # filas sin source_path (subida anterior a medias) no cuentan como conocidas: se borran y se reintentan
    rows = rest("GET", f"client_sign_docs?select=id,drive_file_id,source_path,status,seq,kind&client_project_id=eq.{cp['id']}")
    for r in rows:
        if not r["source_path"] and r["status"] == "detected":
            rest("DELETE", f"client_sign_docs?id=eq.{r['id']}", prefer="return=minimal")
    rows = [r for r in rows if r["source_path"] or r["status"] != "detected"]
    known = {r["drive_file_id"] for r in rows}
    annex_n = max([r["seq"] for r in rows if r["kind"] == "annex"] + [0])
    found, failed = 0, []
    for f in sorted(files, key=lambda f: f["name"].lower()):
        k = classify(f["name"])
        if not k or f["id"] in known:
            continue
        try:
            kind, seq = k
            if kind == "annex" and seq == 0:
                seq = annex_n + 1
            if f["mimeType"] == "application/pdf":
                pdf = gget(at, f"https://www.googleapis.com/drive/v3/files/{f['id']}?alt=media&supportsAllDrives=true", raw=True)
            else:
                pdf = gget(at, f"https://www.googleapis.com/drive/v3/files/{f['id']}/export?mimeType=application/pdf", raw=True)
            pages = len(pymupdf.open(stream=pdf, filetype="pdf"))
            row = rest("POST", "client_sign_docs", {"client_project_id": cp["id"], "kind": kind, "seq": seq,
                       "title": re.sub(r"\.pdf$", "", f["name"], flags=re.I), "drive_file_id": f["id"],
                       "page_count": pages, "source_sha256": hashlib.sha256(pdf).hexdigest()})[0]
            path = f"{cp['id']}/{row['id']}/source.pdf"
            try:
                put_obj(path, pdf, "application/pdf")
                rest("PATCH", f"client_sign_docs?id=eq.{row['id']}", {"source_path": path})
            except Exception:
                rest("DELETE", f"client_sign_docs?id=eq.{row['id']}", prefer="return=minimal")  # sin PDF no sirve: fuera
                raise
            if kind == "annex":
                annex_n = max(annex_n, seq)
            found += 1
        except Exception as e:
            failed.append(f"{f['name']}: {e}"[:200])
    notify("Firma: documentos detectados",
           f"{found} nuevo(s) en la carpeta Drive; revísalos y márcalos 'listo para firmar'."
           + (f" No pude importar {len(failed)}: " + " | ".join(failed) if failed else ""),
           cp["id"], "warning" if failed else "info")


def drive_put(folder, name, pdf, doc_id):
    """Sube/actualiza el PDF firmado en la carpeta Drive con el primer token que pueda (como detect)."""
    err = None
    for tok in TOKENS:
        try:
            return drive_put_with(drive_token(tok), folder, name, pdf, doc_id)
        except Exception as e:
            err = e
    raise err


def drive_put_with(at, folder, name, pdf, doc_id):
    """Mismo nombre = misma versión: si ya existe se actualiza (idempotente si el cron reintenta).
    Solo se actualizan ficheros que creó ESTE worker (appProperties esign_doc=<id>): nunca se pisa un fichero de una persona."""
    assert re.fullmatch(r"[0-9a-f-]{36}", doc_id), doc_id
    q = urllib.parse.quote(f"'{folder}' in parents and name='{name.replace(chr(92), '').replace(chr(39), chr(92) + chr(39))}' and trashed=false"
                           f" and appProperties has {{ key='esign_doc' and value='{doc_id}' }}")
    hit = gget(at, f"https://www.googleapis.com/drive/v3/files?q={q}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true")["files"]
    meta = {} if hit else {"name": name, "parents": [folder], "mimeType": "application/pdf", "appProperties": {"esign_doc": doc_id}}
    b = "esign-boundary-7f3a"
    body = (f"--{b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{json.dumps(meta)}\r\n"
            f"--{b}\r\nContent-Type: application/pdf\r\n\r\n").encode() + pdf + f"\r\n--{b}--".encode()
    url = (f"https://www.googleapis.com/upload/drive/v3/files/{hit[0]['id']}" if hit else "https://www.googleapis.com/upload/drive/v3/files") \
        + "?uploadType=multipart&supportsAllDrives=true&fields=id"
    req = urllib.request.Request(url, data=body, method="PATCH" if hit else "POST",
                                 headers={"Authorization": f"Bearer {at}", "Content-Type": f"multipart/related; boundary={b}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)["id"]


def drive_name(label, n, total):
    return f"{label} - signed ({'complete' if n >= total else f'{n} of {total}'}).pdf"


def seal_pending():
    """Tras CADA firma: PDF sellado con las firmas que haya (parcial «1 of 2», el doc sigue 'ready' para los demás)
    → storage + carpeta Drive del cliente. Cuando firman todos ('sealing') → signed.pdf «complete» y status 'signed'."""
    for d in rest("GET", "client_sign_docs?select=*&or=(status.eq.sealing,and(status.eq.ready,seal_requested_at.not.is.null))") or []:
        complete = d["status"] == "sealing"
        try:
            src = get_obj(d["source_path"])
            if hashlib.sha256(src).hexdigest() != d["source_sha256"]:
                raise ValueError("source changed in storage")
            evs = rest("GET", f"client_sign_events?select=*&doc_id=eq.{d['id']}&order=signed_at")
            required = rest("POST", "rpc/sign_required_emails", {"p_cp": d["client_project_id"]}) or []
            done = {e["signer_email"] for e in evs}
            if not evs:
                raise ValueError("no signatures")
            pending = [] if complete else [rest("POST", "rpc/esign_holder_name", {"p_cp": d["client_project_id"], "p_email": r}) or r
                                           for r in required if r not in done]
            signers = [dict(name=e["signer_name"], email=e["signer_email"], ip=e["ip"], seen_sha256=e["seen_sha256"],
                            consent=e["consent_text"],
                            signed_at=datetime.datetime.fromisoformat(e["signed_at"]).astimezone(datetime.UTC).strftime("%Y-%m-%d %H:%M:%S UTC"),
                            initials_png=get_obj(e["initials_path"]), signature_png=get_obj(e["signature_path"])) for e in evs]
            label = f"{'Annex ' + str(d['seq']) + ' · ' if d['kind'] == 'annex' else ''}{d['title']}"
            n = len(signers)
            out, code = seal(src, signers, d["id"].upper(), label, pending=pending)
            path = f"{d['client_project_id']}/{d['id']}/{'signed' if complete else f'partial-{n}'}.pdf"
            put_obj(path, out, "application/pdf")
            # Drive: no bloquea el sellado (el PDF ya está en el portal); se avisa al admin si falla.
            # shortcut: sin reintento automático de Drive; si falla, el siguiente sellado (o «Reintentar») lo vuelve a subir.
            try:
                cp = (rest("GET", f"client_projects?select=drive_folder_url&id=eq.{d['client_project_id']}") or [{}])[0]
                fid = folder_id(cp.get("drive_folder_url"))
                if fid:
                    drive_put(fid, drive_name(label, n, n + len(pending)), out, d["id"])
            except Exception as e:
                notify("Firma: no pude subir el PDF firmado a Drive", f"{label}: {e}"[:500], d["id"], "warning")
            if complete:
                rest("PATCH", f"client_sign_docs?id=eq.{d['id']}&status=eq.sealing",
                     {"status": "signed", "signed_path": path, "signed_sha256": hashlib.sha256(out).hexdigest(), "cert_code": code,
                      "signed_count": n, "seal_requested_at": None,
                      "signed_at": datetime.datetime.now(datetime.UTC).isoformat(), "error": None}, prefer="return=minimal")
                notify("Documento firmado por todos los titulares", f"{label} · código {code}", d["id"])
            else:  # si entró otra firma mientras sellaba, seal_requested_at cambió y el próximo cron resella
                rest("PATCH", f"client_sign_docs?id=eq.{d['id']}&status=eq.ready", {"signed_path": path, "signed_count": n, "error": None}, prefer="return=minimal")
                rest("PATCH", f"client_sign_docs?id=eq.{d['id']}&seal_requested_at=eq.{urllib.parse.quote(d['seal_requested_at'])}",
                     {"seal_requested_at": None}, prefer="return=minimal")
            print("sealed", d["id"], f"{n}/{n + len(pending)}", code)
        except Exception as e:
            try:
                if complete:
                    rest("PATCH", f"client_sign_docs?id=eq.{d['id']}", {"status": "failed", "error": str(e)[:500]}, prefer="return=minimal")
                else:  # un parcial roto no bloquea al resto de titulares: sigue 'ready'; el sello final se hace igual
                    rest("PATCH", f"client_sign_docs?id=eq.{d['id']}", {"seal_requested_at": None, "error": str(e)[:500]}, prefer="return=minimal")
            except Exception as e2:  # si Supabase cae, se queda como estaba y el próximo cron lo reintenta
                print("mark failed failed:", d["id"], e2, file=sys.stderr)
            notify("Firma: fallo al sellar", f"{d['title']}: {e}", d["id"], "error")


def main(what="all"):
    try:
        if what in ("detect", "all"):
            detect()
    finally:  # el sellado de quien ya firmó corre aunque la detección falle
        if what in ("seal", "all"):
            seal_pending()


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "all")

"""Qué fichero de la carpeta Drive es el contrato y cuáles los anexos (por el nombre)."""
import re

CONTRACT_RE = re.compile(r"contrat|contract|agreement|perjanjian|ppjb|kontrak|pkk|lease", re.I)
ANNEX_RE = re.compile(r"anexo|annex|addend|lampiran|appendix|schedule|adenda", re.I)
SKIP_RE = re.compile(r"signed|firmad|kwitansi|receipt|recibo|invoice|factura|draft|borrador|copy of", re.I)


def classify(name):
    """('contract'|'annex', seq) o None. Anexo gana a contrato ('Annex 1 to the contract')."""
    if SKIP_RE.search(name):
        return None
    if ANNEX_RE.search(name):
        m = re.search(r"(?:anexo|annex|addend\w*|lampiran|appendix|schedule|adenda)\s*[#nº°.-]*\s*(\d+)", name, re.I)
        return ("annex", int(m.group(1)) if m else 0)
    if CONTRACT_RE.search(name):
        return ("contract", 0)
    return None

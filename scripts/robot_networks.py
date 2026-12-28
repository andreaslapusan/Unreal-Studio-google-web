#!/usr/bin/env python3
"""Networks of cloud and mail-security companies -> SQL for public.robot_networks (used by resolve_short_link).

  robot_networks.py <empty out dir> [ip2asn-combined.tsv.gz]   writes 00.sql, 01.sql ... ; run them in order
  robot_networks.py --selftest

Source: https://iptoasn.com (public domain). Without a file it is downloaded. Never touches the database.
Company list = the rule of the 28-dic-2026 funnel study, without look-alikes (San Francisco, Amazonas, Google Fiber homes).
"""
import datetime, gzip, ipaddress, os, re, sys, urllib.request

URL = "https://iptoasn.com/data/ip2asn-combined.tsv.gz"
ROBOT = re.compile(r"\b(?:microsoft|amazon(?=[-. ]|$)|google|hetzner|digitalocean|ovh|m247\b|datacamp\b|barracuda|proofpoint|zscaler|mimecast"
                   r"|contabo|oracle|alibaba|tencent|linode|akamai|leaseweb|cloudflare|cisco|palo.alto.networks|trend ?micro|sophos)", re.I)
HOMES = re.compile(r"google.?fiber|googlewifi|ovh-telecom|amazon telecom|ciscom ltd", re.I)  # internet lines of homes, or a namesake
CHUNK = 5000  # rows per file: jobs/ios-native/sql.sh passes the SQL as one argument (128 KB limit)


def is_robot(name):
    return bool(ROBOT.search(name)) and not HOMES.search(name)


def networks(lines):
    nets = {4: [], 6: []}
    for line in lines:
        first, last, _asn, _cc, name = line.rstrip("\n").split("\t")
        if is_robot(name):
            for n in ipaddress.summarize_address_range(ipaddress.ip_address(first), ipaddress.ip_address(last)):
                nets[n.version].append(n)
    return [str(n) for v in (4, 6) for n in ipaddress.collapse_addresses(nets[v])]


def sql_files(nets, day):
    out = [f"insert into public.robot_networks (net, seen_on) select unnest('{{{','.join(nets[i:i + CHUNK])}}}'::cidr[]), '{day}'\n"
           f"on conflict (net) do update set seen_on = excluded.seen_on;\n" for i in range(0, len(nets), CHUNK)]
    # old networks go only when the whole new list is in
    out.append(f"delete from public.robot_networks where seen_on < '{day}'\n"
               f"  and (select count(*) from public.robot_networks where seen_on = '{day}') >= {len(nets)};\n"
               f"select count(*) as networks, {len(nets)} as expected, min(seen_on) as oldest from public.robot_networks;\n")
    return out


def selftest():
    for n in ("MICROSOFT-CORP-MSN-AS-BLOCK - Microsoft Corporation", "AMAZON-02 - Amazon.com, Inc.", "HETZNER-AS Hetzner Online GmbH",
              "OVH OVH SAS", "PAN0001 - PALO ALTO NETWORKS", "CISCOSYSTEMS - CISCO SYSTEMS, INC."):
        assert is_robot(n), n
    for n in ("USFCA - University of San Francisco", "AMAZONET TELECOMUNICACOES LTDA", "GOOGLE-FIBER - Google Fiber Inc.", "OVH-TELECOM OVH SAS",
              "COVH-AS-AP - CITY OF VICTOR HARBOR", "PAUSD-EXT - Palo Alto Unified School District", "DTAG Deutsche Telekom AG"):
        assert not is_robot(n), n
    nets = networks(["10.0.0.0\t10.0.0.255\t1\tUS\tGOOGLE - Google LLC\n", "10.0.1.0\t10.0.1.255\t1\tUS\tGOOGLE - Google LLC\n",
                     "10.0.2.0\t10.0.2.255\t2\tDE\tDTAG Deutsche Telekom AG\n", "2001:db8::\t2001:db8::ffff\t1\tUS\tGOOGLE - Google LLC\n"])
    assert nets == ["10.0.0.0/23", "2001:db8::/112"], nets
    f = sql_files(nets, "2026-12-28")
    assert len(f) == 2 and ">= 2" in f[1]
    print("ok")


def main(out, src=None):
    os.makedirs(out, exist_ok=True)
    if os.listdir(out):
        sys.exit(f"{out} is not empty")
    if not src:
        src = urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "curl/8"}), timeout=60)
    nets = networks(gzip.open(src, "rt", errors="replace"))
    if len(nets) < 10000:  # normal: about 27,000
        sys.exit(f"only {len(nets)} networks: source looks broken, nothing written")
    files = sql_files(nets, datetime.date.today().isoformat())
    for i, sql in enumerate(files):
        with open(os.path.join(out, f"{i:02}.sql"), "w") as fh:
            fh.write(sql)
    print(len(nets), "networks,", len(files), "files in", out)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    selftest() if sys.argv[1] == "--selftest" else main(*sys.argv[1:3])

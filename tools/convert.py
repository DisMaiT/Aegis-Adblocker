#!/usr/bin/env python3
"""
Convert ABP-syntax filter lists (EasyList / EasyPrivacy) into:
  1. declarativeNetRequest static rulesets (JSON), chunked to stay within limits
  2. A compiled cosmetic-filter bundle:
       - generic.css        (generic element-hiding stylesheet, precompiled)
       - cosmetic.json      (per-domain selectors, unhide exceptions, generic exceptions)
Usage: python3 convert.py <easylist_repo> <out_dir>
"""
import json, os, re, sys, itertools

MAX_RULES_PER_CHUNK = 29500

RESOURCE_MAP = {
    "script": "script", "image": "image", "img": "image",
    "stylesheet": "stylesheet", "css": "stylesheet",
    "object": "object", "object-subrequest": "object",
    "xmlhttprequest": "xmlhttprequest", "xhr": "xmlhttprequest",
    "subdocument": "sub_frame", "frame": "sub_frame",
    "ping": "ping", "beacon": "ping",
    "websocket": "websocket",
    "media": "media", "font": "font", "other": "other",
    "document": "main_frame", "doc": "main_frame",
    "popup": "main_frame",
}
IGNORED_IF_PRESENT = {
    "csp", "redirect", "redirect-rule", "rewrite", "removeparam", "queryprune",
    "replace", "header", "cookie", "inline-script", "inline-font", "mp4",
    "empty", "webrtc", "badfilter", "all", "important", "genericblock",
    "strict1p", "strict3p", "cname", "denyallow", "method", "to", "from",
    "permissions", "urltransform", "ipaddress",
}
CTRL = re.compile(r"[^\x20-\x7e]")

stats = {"net_block": 0, "net_allow": 0, "skipped_net": 0,
         "cos_generic": 0, "cos_domain": 0, "cos_unhide": 0,
         "cos_generic_except": 0, "skipped_cos": 0, "elemhide_disable": 0}


def is_ascii(s):
    return not CTRL.search(s)


def parse_options(opts_str):
    """Return dict of DNR condition fragments, or None if rule unsupported."""
    cond = {}
    res_inc, res_exc = [], []
    if not opts_str:
        return cond
    for raw in opts_str.split(","):
        o = raw.strip()
        if not o:
            continue
        neg = o.startswith("~")
        key = o[1:] if neg else o
        low = key.lower()
        if low.startswith("domain=") or low.startswith("from="):
            doms = key.split("=", 1)[1].split("|")
            inc, exc = [], []
            for d in doms:
                d = d.strip().lower()
                if not d or not is_ascii(d):
                    continue
                if d.startswith("~"):
                    exc.append(d[1:])
                else:
                    inc.append(d)
            if inc:
                cond["initiatorDomains"] = inc
            if exc and not inc:
                cond["excludedInitiatorDomains"] = exc
            elif not inc and not exc:
                return None
            continue
        if low in ("third-party", "3p"):
            cond["domainType"] = "firstParty" if neg else "thirdParty"
            continue
        if low in ("first-party", "1p"):
            cond["domainType"] = "thirdParty" if neg else "firstParty"
            continue
        if low == "match-case":
            cond["isUrlFilterCaseSensitive"] = True
            continue
        if low in ("elemhide", "generichide", "ghide", "ehide", "specifichide", "shide"):
            cond.setdefault("_cosmetic_disable", []).append(low)
            continue
        if low in RESOURCE_MAP:
            (res_exc if neg else res_inc).append(RESOURCE_MAP[low])
            continue
        if low in IGNORED_IF_PRESENT:
            return None
        # unknown option -> unsupported
        return None
    if res_inc:
        cond["resourceTypes"] = sorted(set(res_inc))
    elif res_exc:
        cond["excludedResourceTypes"] = sorted(set(res_exc) | {"main_frame"})
    return cond


def extract_domain(url_filter):
    m = re.match(r"^\|\|([a-z0-9.*-]+)\^?$", url_filter, re.I)
    return m.group(1).lower().rstrip(".") if m else None


def convert_network_line(line):
    """Return ('block'|'allow', dnr_rule_condition) or ('cosmetic_disable', domain) or None."""
    allow = line.startswith("@@")
    if allow:
        line = line[2:]
    # regex rules unsupported (100-regex DNR cap; skip)
    if len(line) > 2 and line.startswith("/") and line.rstrip("$").endswith("/"):
        return None
    # split options at last '$' if the tail looks like options
    url_part, opts = line, ""
    if "$" in line:
        head, tail = line.rsplit("$", 1)
        if re.match(r"^~?[a-z][a-z0-9_=|.,~*-]*$", tail, re.I) and head:
            url_part, opts = head, tail
    if not url_part or url_part == "*":
        return None
    if not is_ascii(url_part):
        return None
    if "##" in url_part or "#@#" in url_part or "#?#" in url_part:
        return None
    cond = parse_options(opts)
    if cond is None:
        return None
    if "_cosmetic_disable" in cond:
        if allow:
            d = extract_domain(url_part)
            if d and "*" not in d:
                return ("cosmetic_disable", d)
        return None
    # final urlFilter sanity for DNR: no spaces, '|' only as anchors, not regex-like
    if " " in url_part or "$" in url_part:
        return None
    inner = url_part
    if inner.startswith("||"):
        inner = inner[2:]
    elif inner.startswith("|"):
        inner = inner[1:]
    if inner.endswith("|"):
        inner = inner[:-1]
    if "|" in inner:
        return None
    cond["urlFilter"] = url_part
    cond.setdefault("isUrlFilterCaseSensitive", False)
    return ("allow" if allow else "block", cond)


def convert_network_files(files, out_dir, ruleset_name, start_priority_block=1):
    rules = []
    rid = 1
    for path in files:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("!") or line.startswith("["):
                    continue
                if "##" in line or "#@#" in line or "#?#" in line or "#$#" in line:
                    continue
                r = convert_network_line(line)
                if r is None:
                    stats["skipped_net"] += 1
                    continue
                kind, payload = r
                if kind == "cosmetic_disable":
                    COSMETIC_DISABLE.add(payload)
                    stats["elemhide_disable"] += 1
                    continue
                action = {"type": "block"} if kind == "block" else {"type": "allow"}
                prio = 1 if kind == "block" else 2
                rules.append({"id": rid, "priority": prio,
                              "action": action, "condition": payload})
                rid += 1
                stats["net_block" if kind == "block" else "net_allow"] += 1
    # chunk
    chunks = [rules[i:i + MAX_RULES_PER_CHUNK]
              for i in range(0, len(rules), MAX_RULES_PER_CHUNK)] or [[]]
    names = []
    for i, chunk in enumerate(chunks, 1):
        for j, rule in enumerate(chunk, 1):
            rule["id"] = j
        name = f"{ruleset_name}_{i}.json"
        with open(os.path.join(out_dir, name), "w") as f:
            json.dump(chunk, f, separators=(",", ":"))
        names.append((f"{ruleset_name}_{i}", name, len(chunk)))
    return names


SEL_BAD = re.compile(r"[{}]|^\s*$")

def convert_cosmetic_files(files, generic, domain_map, unhide_map,
                           generic_unhide, generic_except):
    for path in files:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.rstrip("\n")
                if not line or line.startswith("!") or line.startswith("["):
                    continue
                if "#?#" in line or "#$#" in line or "##+js(" in line or "##^" in line:
                    stats["skipped_cos"] += 1
                    continue
                unhide = "#@#" in line
                sep = "#@#" if unhide else "##"
                if sep not in line:
                    continue
                doms_part, sel = line.split(sep, 1)
                sel = sel.strip()
                if not sel or SEL_BAD.search(sel) or not is_ascii(sel):
                    stats["skipped_cos"] += 1
                    continue
                doms = [d.strip().lower() for d in doms_part.split(",") if d.strip()] if doms_part else []
                pos = [d for d in doms if not d.startswith("~") and is_ascii(d)]
                neg = [d[1:] for d in doms if d.startswith("~") and is_ascii(d[1:])]
                if unhide:
                    if pos:
                        for d in pos:
                            unhide_map.setdefault(d, []).append(sel)
                        stats["cos_unhide"] += 1
                    else:
                        generic_unhide.add(sel)
                    continue
                if pos:
                    for d in pos:
                        domain_map.setdefault(d, []).append(sel)
                    stats["cos_domain"] += 1
                elif neg:
                    generic_except.append([sel, neg])
                    stats["cos_generic_except"] += 1
                else:
                    generic.add(sel)
                    stats["cos_generic"] += 1


# Tracking params stripped from navigations (URL cleaning)
TRACKING_PARAMS = [
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
    "utm_name", "utm_cid", "utm_reader", "utm_viz_id", "utm_pubreferrer", "utm_swu",
    "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "fbclid", "msclkid", "yclid",
    "twclid", "ttclid", "li_fat_id", "igshid", "mc_eid", "mc_cid", "mkt_tok",
    "_hsenc", "_hsmi", "hsCtaTracking", "vero_id", "vero_conv", "oly_anon_id",
    "oly_enc_id", "rb_clickid", "s_cid", "ml_subscriber", "ml_subscriber_hash",
    "ceid", "spm", "scid",
]

def build_cleanurl_ruleset(rules_dir):
    rules = []
    rid = 1
    for p in TRACKING_PARAMS:
        rules.append({
            "id": rid, "priority": 1,
            "action": {"type": "redirect",
                       "redirect": {"transform": {"queryTransform": {"removeParams": [p]}}}},
            "condition": {"urlFilter": p + "=", "isUrlFilterCaseSensitive": False,
                          "resourceTypes": ["main_frame"]},
        })
        rid += 1
    with open(os.path.join(rules_dir, "cleanurl_1.json"), "w") as f:
        json.dump(rules, f, separators=(",", ":"))
    return [("cleanurl_1", "cleanurl_1.json", len(rules))]


def fp(line):
    # two 32-bit FNV-1a passes with different offsets -> 16 hex chars
    # (fast enough to run as plain Number math in the extension's JS)
    data = line.encode("utf-8", "replace")
    h1, h2 = 0x811C9DC5, 0xCBF29CE4
    for b in data:
        h1 = ((h1 ^ b) * 0x01000193) & 0xFFFFFFFF
        h2 = ((h2 ^ b) * 0x01000193) & 0xFFFFFFFF
    return format(h1, "08x") + format(h2, "08x")

FINGERPRINTS = set()

def fingerprint_files(files):
    for path in files:
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("!") and not line.startswith("["):
                    FINGERPRINTS.add(fp(line))


def main():
    repo, out = sys.argv[1], sys.argv[2]
    rules_dir = os.path.join(out, "rules")
    os.makedirs(rules_dir, exist_ok=True)
    el = lambda *n: [os.path.join(repo, "easylist", x) for x in n]
    ep = lambda *n: [os.path.join(repo, "easyprivacy", x) for x in n]
    fb = lambda *n: [os.path.join(repo, "fanboy-addon", x) for x in n]
    ck = lambda *n: [os.path.join(repo, "easylist_cookie", x) for x in n]

    global COSMETIC_DISABLE
    COSMETIC_DISABLE = set()

    ads_files = el("easylist_adservers.txt", "easylist_adservers_popup.txt",
                   "easylist_general_block.txt", "easylist_general_block_dimensions.txt",
                   "easylist_general_block_popup.txt", "easylist_specific_block.txt",
                   "easylist_specific_block_popup.txt", "easylist_thirdparty.txt",
                   "easylist_thirdparty_popup.txt",
                   "easylist_allowlist.txt", "easylist_allowlist_dimensions.txt",
                   "easylist_allowlist_popup.txt")
    priv_files = [p for p in
                  (ep("easyprivacy_general.txt", "easyprivacy_specific.txt",
                      "easyprivacy_thirdparty.txt", "easyprivacy_trackingservers.txt",
                      "easyprivacy_trackingservers_thirdparty.txt",
                      "easyprivacy_allowlist.txt"))
                  if os.path.exists(p)]
    # include any general easyprivacy files that exist
    epdir = os.path.join(repo, "easyprivacy")
    priv_files = sorted({os.path.join(epdir, f) for f in os.listdir(epdir)
                         if f.endswith(".txt") and "cname" not in f
                         and "abp" not in f and "international" not in f})

    annoy_files = (fb("fanboy_annoyance_general_block.txt", "fanboy_annoyance_specific_block.txt",
                      "fanboy_annoyance_thirdparty.txt", "fanboy_annoyance_allowlist.txt",
                      "fanboy_social_general_block.txt", "fanboy_social_specific_block.txt",
                      "fanboy_social_thirdparty.txt", "fanboy_social_allowlist.txt",
                      "fanboy_newsletter_general_block.txt", "fanboy_newsletter_allowlist.txt")
                   + ck("easylist_cookie_general_block.txt", "easylist_cookie_specific_block.txt",
                        "easylist_cookie_thirdparty.txt", "easylist_cookie_allowlist.txt"))

    ads = convert_network_files([p for p in ads_files if os.path.exists(p)], rules_dir, "ads")
    priv = convert_network_files(priv_files, rules_dir, "privacy")
    annoy = convert_network_files([p for p in annoy_files if os.path.exists(p)], rules_dir, "annoy")
    clean = build_cleanurl_ruleset(rules_dir)

    generic, generic_unhide = set(), set()
    domain_map, unhide_map, generic_except = {}, {}, []
    cos_files = el("easylist_general_hide.txt", "easylist_specific_hide.txt",
                   "easylist_allowlist_general_hide.txt")
    convert_cosmetic_files([p for p in cos_files if os.path.exists(p)],
                           generic, domain_map, unhide_map, generic_unhide, generic_except)

    # annoyance cosmetics compiled separately so they can be toggled
    a_generic, a_generic_unhide = set(), set()
    a_domain_map, a_unhide_map, a_generic_except = {}, {}, []
    annoy_cos_files = (fb("fanboy_annoyance_general_hide.txt", "fanboy_annoyance_specific_hide.txt",
                          "fanboy_annoyance_allowlist_general_hide.txt",
                          "fanboy_social_general_hide.txt", "fanboy_social_specific_hide.txt",
                          "fanboy_social_allowlist_general_hide.txt",
                          "fanboy_newsletter_general_hide.txt",
                          "fanboy_newsletter_allowlist_general_hide.txt")
                       + ck("easylist_cookie_general_hide.txt", "easylist_cookie_specific_hide.txt",
                            "easylist_cookie_allowlist_general_hide.txt"))
    convert_cosmetic_files([p for p in annoy_cos_files if os.path.exists(p)],
                           a_generic, a_domain_map, a_unhide_map, a_generic_unhide, a_generic_except)
    a_generic -= a_generic_unhide
    with open(os.path.join(rules_dir, "annoy_generic.css"), "w") as f:
        gs = sorted(a_generic)
        CH = 400
        for i in range(0, len(gs), CH):
            f.write(",\n".join(gs[i:i + CH]))
            f.write("\n{display:none!important}\n")
    with open(os.path.join(rules_dir, "annoy_cosmetic.json"), "w") as f:
        json.dump({"domains": a_domain_map, "unhide": a_unhide_map,
                   "genericExcept": a_generic_except, "disabled": []},
                  f, separators=(",", ":"))

    # fingerprints of every source line we have already processed (for self-update diffing)
    fingerprint_files(list(ads_files) + list(priv_files) + list(annoy_files)
                      + list(cos_files) + list(annoy_cos_files))
    with open(os.path.join(rules_dir, "fingerprints.json"), "w") as f:
        json.dump(sorted(FINGERPRINTS), f, separators=(",", ":"))

    # remove generic-unhide selectors from the generic set
    generic -= generic_unhide

    # generic.css — chunk selectors into rule blocks
    gen_sorted = sorted(generic)
    with open(os.path.join(out, "rules", "generic.css"), "w") as f:
        CH = 400
        for i in range(0, len(gen_sorted), CH):
            f.write(",\n".join(gen_sorted[i:i + CH]))
            f.write("\n{display:none!important}\n")

    with open(os.path.join(out, "rules", "cosmetic.json"), "w") as f:
        json.dump({
            "domains": domain_map,
            "unhide": unhide_map,
            "genericExcept": generic_except,
            "disabled": sorted(COSMETIC_DISABLE),
        }, f, separators=(",", ":"))

    manifest_rulesets = [
        {"id": rid, "enabled": True, "path": f"rules/{fname}"}
        for rid, fname, _n in ads + priv + annoy + clean
    ]
    with open(os.path.join(out, "rules", "rulesets.json"), "w") as f:
        json.dump(manifest_rulesets, f, indent=1)

    print(json.dumps(stats, indent=1))
    for rid, fname, n in ads + priv + annoy + clean:
        print(f"  ruleset {rid}: {n} rules")
    print(f"  annoyance generic selectors: {len(a_generic)}")
    print(f"  fingerprints: {len(FINGERPRINTS)}")
    print(f"  generic selectors: {len(gen_sorted)}")
    print(f"  domain-specific cosmetic domains: {len(domain_map)}")


if __name__ == "__main__":
    main()

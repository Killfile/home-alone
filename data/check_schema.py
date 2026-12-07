"""Regression check: does data/prices.schema.json agree with data/validate.py?

Run this whenever either the schema or the validator changes. For every
prices-*.yaml in data/locations/ it runs both verdicts and reports any file where
they disagree, exiting non-zero if there is a disagreement.

validate.py is the authority; the schema is a faithful JSON Schema (draft 2020-12)
transcription of it. Warnings from validate.py are ignored (JSON Schema has no
warning concept); only the PASS/FAIL verdict is compared.

Two diagnostics keep the output readable:

1. The top-level schema is `anyOf[priceCheck, historic]`, so a file that passes
   via one branch still accumulates the *other* branch's failures. To avoid
   cross-branch false leaves, a disagreeing file is re-validated against ONLY its
   intended branch (price-check if it has top-level `stores`, else historic).

2. Composite keywords (`not`, `anyOf`, `if`/`then`) emit full-instance-dump
   messages. `leaves()` recurses into each error's `context` and keeps only
   genuine basic-keyword violations (type/required/minimum/...), skipping the
   composite-keyword dumps.
"""
import sys
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
import validate as v  # noqa: E402

schema = yaml.safe_load((HERE / "prices.schema.json").read_text())
Draft202012Validator.check_schema(schema)
validator = Draft202012Validator(schema)

# Genuine leaf violations. Composite keywords (not/anyOf/allOf/if/then) and
# structural keywords (properties/items/...) are skipped: their messages are
# full-instance dumps or branch wrappers, not the real cause.
BASIC = {
    "type", "required", "minimum", "maximum", "pattern", "enum", "const",
    "uniqueItems", "minItems", "maxItems", "multipleOf", "minLength", "maxLength",
}


def leaves(errs):
    """Recurse into each error's context, keeping only basic-keyword leaves."""
    out = []
    for e in errs:
        ctx = getattr(e, "context", None)
        if ctx:
            out.extend(leaves(ctx))
        elif e.validator in BASIC:
            out.append(e)
    return out


def branch_for(data):
    """Pick the top-level branch a file is intended to match.

    validate.py dispatches on the FIRST present key (stores > entries >
    inflation_only); a file with `stores` is a price-check file, otherwise it is
    a historic file.
    """
    if isinstance(data, dict) and "stores" in data:
        return "priceCheck"
    return "historic"


files = sorted(HERE.glob("locations/prices-*.yaml"))
disagree = 0
schema_fail = 0
py_fail = 0
cause_counts = {}
for f in files:
    py = v.validate_file(str(f))
    py_ok = py.ok

    data = yaml.safe_load(f.read_text())
    errs = sorted(validator.iter_errors(data), key=lambda e: list(e.path))
    sc_ok = len(errs) == 0

    if py_ok != sc_ok:
        disagree += 1
        print(f"DISAGREE  {f.name}:  validate.py={'PASS' if py_ok else 'FAIL'}  schema={'PASS' if sc_ok else 'FAIL'}")
        if not py_ok:
            for m in py.errors:
                print(f"    py   : {m}")
        if not sc_ok:
            # Re-validate against only the intended branch to drop cross-branch noise.
            # Keep the parent's $defs so #/$defs/... references still resolve.
            branch = branch_for(data)
            branch_schema = dict(schema["$defs"][branch])
            branch_schema["$defs"] = schema["$defs"]
            sub = Draft202012Validator(branch_schema)
            sub_errs = sorted(sub.iter_errors(data), key=lambda e: list(e.path))
            for e in leaves(sub_errs):
                loc = "/".join(str(p) for p in e.path) or "<root>"
                key = f"{e.validator}@{loc.split('/')[0]}"
                cause_counts[key] = cause_counts.get(key, 0) + 1
                print(f"    schema[{branch}]: {loc}: {e.message}")
    else:
        if not py_ok:
            py_fail += 1
        if not sc_ok:
            schema_fail += 1

print(f"\n{len(files)} files checked.  "
      f"validate.py FAIL={py_fail}  schema FAIL={schema_fail}  DISAGREEMENTS={disagree}")
print("\nCause counts (validator@top-level-path):")
for key, n in sorted(cause_counts.items(), key=lambda kv: -kv[1]):
    print(f"  {n:4d}  {key}")
sys.exit(1 if disagree else 0)

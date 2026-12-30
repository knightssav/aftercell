"""Independent, deliberately small interpreter. No formula string is passed to eval."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from decimal import Decimal, ROUND_HALF_UP
import hashlib
import json
from math import isclose, isfinite, prod
from pathlib import Path
import re
from time import perf_counter

ROOT = Path(__file__).resolve().parent
VALUE = re.compile(r"(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?")
A1 = re.compile(r"\$?([A-Z]{1,3})\$?([1-9]\d*)")
RC = re.compile(r"R(\[[+-]?\d+\]|\d+)?C(\[[+-]?\d+\]|\d+)?")
SYMBOL = re.compile(r"[A-Z][A-Z0-9_.]*")


class Unsupported(ValueError):
    pass


def a1(token):
    m = A1.fullmatch(token)
    if not m:
        raise Unsupported(token)
    c = 0
    for ch in m[1]:
        c = c * 26 + ord(ch) - 64
    return int(m[2]), c


def coord(part, origin):
    if part is None:
        return origin
    return origin + int(part[1:-1]) if part.startswith("[") else int(part)


class Parser:
    def __init__(self, src, target, r1c1):
        if len(src) > 4096:
            raise Unsupported("too long")
        self.t = src.upper().strip().removeprefix("=")
        self.i = 0
        self.target = target
        self.r1c1 = r1c1
        self.refs = set()

    def peek(self):
        while self.i < len(self.t) and self.t[self.i].isspace():
            self.i += 1
        return self.t[self.i:self.i + 1]

    def take(self, op):
        if self.peek() != op:
            raise Unsupported(self.t[self.i:])
        self.i += 1

    def ref(self):
        m = (RC if self.r1c1 else A1).match(self.t, self.i)
        if not m:
            raise Unsupported("reference")
        self.i = m.end()
        if self.r1c1:
            rc = (coord(m[1], self.target[0]), coord(m[2], self.target[1]))
        else:
            rc = a1(m[0])
        if min(rc) < 1:
            raise Unsupported("invalid reference")
        return rc

    def atom(self):
        ch = self.peek()
        if ch == "(":
            self.i += 1
            x = self.expression()
            self.take(")")
            return x
        if ch in ("+", "-"):
            self.i += 1
            return ("*", -1.0 if ch == "-" else 1.0, self.atom())
        m = VALUE.match(self.t, self.i)
        if m:
            self.i = m.end()
            return float(m[0])
        fn = SYMBOL.match(self.t, self.i)
        if fn and self.t[fn.end():fn.end() + 1] == "(":
            self.i = fn.end() + 1
            params = [self.expression()]
            while self.peek() in (",", ";"):
                self.i += 1
                params.append(self.expression())
            self.take(")")
            return ("call", fn[0], params)
        pos = self.ref()
        if self.peek() == ":":
            self.i += 1
            self.peek()
            stop = self.ref()
            if (abs(stop[0] - pos[0]) + 1) * (abs(stop[1] - pos[1]) + 1) > 5000:
                raise Unsupported("range")
            keys = [(i, j) for i in range(min(pos[0], stop[0]), max(pos[0], stop[0]) + 1)
                    for j in range(min(pos[1], stop[1]), max(pos[1], stop[1]) + 1)]
            self.refs.update(keys)
            return ("range", keys)
        self.refs.add(pos)
        return ("cell", pos)

    def expression(self, minimum=0):
        x = self.atom()
        while self.peek() == "%":
            self.i += 1
            x = ("/", x, 100.0)
        while True:
            op = self.peek()
            priority = {"+": 1, "-": 1, "*": 2, "/": 2, "^": 3}.get(op, -1)
            if priority < minimum:
                return x
            self.i += 1
            x = (op, x, self.expression(priority + 1))

    def parse(self):
        tree = self.expression()
        if self.peek() or self.target in self.refs:
            raise Unsupported("unparsed or circular")
        return tree


def calc(x, env):
    if isinstance(x, float):
        return x
    op = x[0]
    if op == "cell":
        return env[x[1]]
    if op == "range":
        return [env[k] for k in x[1] if k in env]
    if op == "call":
        name = x[1]
        args = []
        for a in x[2]:
            y = calc(a, env)
            args.extend(y if isinstance(y, list) else [y])
        if name == "SUM":
            return sum(args)
        if name == "AVERAGE":
            return sum(args) / len(args)
        if name == "MIN":
            return min(args)
        if name == "MAX":
            return max(args)
        if name == "PRODUCT":
            return prod(args)
        if name == "ABS" and len(args) == 1:
            return abs(args[0])
        if name == "ROUND" and len(args) == 2 and abs(args[1]) <= 12:
            return float(Decimal(str(args[0])).quantize(Decimal(10) ** -int(args[1]), rounding=ROUND_HALF_UP))
        raise Unsupported(name)
    a, b = calc(x[1], env), calc(x[2], env)
    if op == "+":
        return a + b
    if op == "-":
        return a - b
    if op == "*":
        return a * b
    if op == "/":
        return a / b
    if op == "^" and abs(b) <= 16:
        return a ** b
    raise Unsupported(op)


def same(x, y):
    return isfinite(x) and isfinite(y) and isclose(x, y, rel_tol=1e-9, abs_tol=1e-8) and abs(x - y) < 0.0001


def bump(v, j):
    return v + max(1, abs(v) * 0.173) * (1 if j % 2 == 0 else -1) + j * 0.031


def compare(source, prediction, ref, env, rc):
    ps = Parser(source, ref, rc)
    pp = Parser(prediction, ref, False)
    a, b = ps.parse(), pp.parse()
    truth = env[ref]
    if not same(calc(a, env), truth):
        return "stale_or_different_cache", 0
    if not same(calc(b, env), truth):
        return "replay_miss", 0
    keys = sorted((ps.refs | pp.refs) & env.keys())
    if not keys or len(keys) > 512:
        return "unverified", 0
    original = {k: env[k] for k in keys}
    checks, changed = 0, False
    try:
        # A separate edit for every direct numeric reference, plus two coupled edits.
        for k in keys:
            env[k] = bump(original[k], 0)
            x, y = calc(a, env), calc(b, env)
            checks += 1
            if not same(x, y):
                return "edit_miss", checks
            changed |= not same(x, truth)
            env[k] = original[k]
        for phase in (1, 4):
            for i, k in enumerate(keys):
                env[k] = bump(original[k], i + phase)
            x, y = calc(a, env), calc(b, env)
            checks += 1
            if not same(x, y):
                return "edit_miss", checks
            changed |= not same(x, truth)
    finally:
        env.update(original)
    return ("passed" if changed else "uninformative"), checks


def pct(a, b):
    return f"{a / b:.1%}" if b else "—"


def summarize(c):
    return " ".join([
        f"{c['passed']:,} passed / {c['attempts']:,} proposed ({pct(c['passed'], c['attempts'])})",
        f"coverage {pct(c['passed'], c['original'])} of {c['original']:,}",
        f"{c['on_constant']:,} on non-formulas",
    ])


def score(mode, policy, data, runs, show=False):
    per_book = defaultdict(Counter)
    by_corpus = defaultdict(Counter)
    errors = Counter()
    all_counts = Counter()
    with (data / f"{mode}.values.jsonl").open() as v, (data / f"{mode}.answers.jsonl").open() as k, \
            (runs / f"{mode}.{policy}.jsonl").open() as predictions:
        for sheet, key, model in zip(map(json.loads, v), map(json.loads, k), map(json.loads, predictions), strict=True):
            assert sheet["id"] == key["id"] == model["id"]
            corpus = key["corpus"]
            book = corpus + "/" + key["book"]
            c = Counter(sheets=1)
            if key["reason"]:
                c["excluded_" + key["reason"]] += 1
                c["excluded_formulas"] += len(key["formulas"])
            else:
                c.update(original=len(key["formulas"]), attempts=len(model["formulas"]),
                         uncached_or_error=key["uncached_or_error"], nonnumeric=key["nonnumeric"],
                         pending=model["pending"], exceptions=model["exceptions"])
                env = {(i, j): n for i, row in enumerate(sheet["grid"], 1)
                       for j, n in enumerate(row, 1) if isinstance(n, (int, float))}
                for cell, guess in model["formulas"].items():
                    r, col = ref = a1(cell)
                    source = key["formulas"].get(f"{r},{col}")
                    count = 0
                    if source is None:
                        verdict = "on_constant"
                    else:
                        try:
                            verdict, count = compare(source, guess, ref, env, corpus == "euses")
                        except (Unsupported, TypeError, KeyError, ArithmeticError, ValueError, RecursionError):
                            verdict = "unverified"
                    c[verdict] += 1
                    c["checks"] += count
                    if verdict != "passed":
                        errors[(key["id"], verdict, re.sub(r"\d+", "#", guess)[:32])] += 1
            per_book[book].update(c)
            by_corpus[corpus].update(c)
            all_counts.update(c)
    all_counts["books"] = len(per_book)
    all_counts["books_with_attempts"] = sum(c["attempts"] > 0 for c in per_book.values())
    all_counts["books_with_numeric_formulas"] = sum(c["original"] > 0 for c in per_book.values())
    print(mode, policy, summarize(all_counts))
    for corpus, c in sorted(by_corpus.items()):
        print(" ", corpus, summarize(c))
    if show:
        print(dict(all_counts))
        print("Most common misses", errors.most_common(12))
        for name, c in per_book.items():
            if c["attempts"] > 8:
                print(name, summarize(c))
    path = runs / f"{mode}.{policy}.jsonl"
    return {"split": mode, "policy": policy, "predictions_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "all": dict(all_counts), "corpora": dict(by_corpus), "workbooks": dict(per_book)}


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("split", choices=["dev", "test"])
    p.add_argument("policy", choices=["conservative", "permissive"])
    p.add_argument("--detail", action="store_true")
    args = p.parse_args()
    start = perf_counter()
    result = score(args.split, args.policy, ROOT / "data", ROOT / "runs", args.detail)
    out = ROOT / "runs" / f"{args.split}.{args.policy}.json"
    out.write_text(json.dumps(result, sort_keys=True, indent=2) + "\n")
    print(f"{perf_counter() - start:.2f}s")

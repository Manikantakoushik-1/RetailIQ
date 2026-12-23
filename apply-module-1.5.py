"""Apply Module 1.5 only to the known, formatted RetailIQ Module 1.4 checkout."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile

HERE = Path(__file__).resolve().parent

SCRIPT_CHANGES = {
    "lint": (
        "eslint src tests vite.config.ts --max-warnings 0",
        "eslint src tests vite.config.ts playwright.config.ts --max-warnings 0",
    ),
    "format": (
        "prettier --write src tests vite.config.ts",
        "prettier --write src tests vite.config.ts playwright.config.ts scripts index.html",
    ),
    "format:check": (
        "prettier --check src tests vite.config.ts",
        "prettier --check src tests vite.config.ts playwright.config.ts scripts index.html",
    ),
    "test:core": (
        "node --experimental-strip-types --test tests/core.test.mjs",
        "node --experimental-strip-types --test tests/core.test.mjs tests/performance-core.test.mjs",
    ),
    "check:bundle": (None, "node scripts/check-bundle.mjs"),
    "test:browser": (None, "playwright test"),
}


def read(path):
    return path.read_text(encoding="utf-8-sig")


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def target_path(root, relative):
    path = root / relative
    if not path.resolve().is_relative_to(root):
        raise ValueError(f"Path escapes repository: {relative}")
    return path


def json_text(value):
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def build_plan(root):
    if not (root / ".git").exists() or not (root / "apps/web/src/pages/analytics-playground.tsx").is_file():
        raise ValueError("Expected a RetailIQ Git checkout with Module 1.4 installed.")
    changes = {}
    manifest = json.loads(read(HERE / "manifest.json"))
    for relative, expected in manifest.items():
        target = target_path(root, relative)
        source = target_path(HERE / "payload", relative)
        replacement = read(source)
        if digest(replacement) != expected["after"]:
            raise ValueError(f"Package integrity check failed: {relative}")
        if target.is_file():
            current = read(target)
            if digest(current) == expected["after"]:
                continue
            if expected["before"] is None or digest(current) != expected["before"]:
                raise ValueError(f"Unexpected existing source (no changes made): {relative}")
        elif target.exists() or expected["before"] is not None:
            raise ValueError(f"Expected original file is missing or not a file: {relative}")
        changes[target] = replacement

    package_path = target_path(root, "apps/web/package.json")
    package = json.loads(read(package_path))
    if package.get("name") != "retailiq-web":
        raise ValueError("Unexpected package.json name.")
    if not {"echarts", "@tanstack/react-table", "@radix-ui/react-dialog"}.issubset(package.get("dependencies", {})):
        raise ValueError("Module 1.4 dependencies are missing. Finish Module 1.4 first.")
    scripts = package.get("scripts")
    if not isinstance(scripts, dict):
        raise ValueError("Missing package scripts.")
    changed = False
    for name, (old, new) in SCRIPT_CHANGES.items():
        current = scripts.get(name)
        if current == new:
            continue
        if current != old:
            raise ValueError(f"Custom npm script conflicts with Module 1.5: {name}")
        scripts[name] = new
        changed = True
    if changed:
        changes[package_path] = json_text(package)

    tsconfig_path = target_path(root, "apps/web/tsconfig.json")
    config = json.loads(read(tsconfig_path))
    include = config.get("include")
    if not isinstance(include, list) or "src" not in include:
        raise ValueError("Unexpected TypeScript configuration.")
    changed = False
    for path in ("tests/browser/**/*.ts", "playwright.config.ts"):
        if path not in include:
            include.append(path)
            changed = True
    if changed:
        changes[tsconfig_path] = json_text(config)

    ignore_path = target_path(root, "apps/web/.gitignore")
    original = read(ignore_path) if ignore_path.exists() else ""
    missing = [
        pattern
        for pattern in ("/test-results/", "/playwright-report/", "/playwright/.cache/")
        if pattern not in original.splitlines()
    ]
    if missing:
        changes[ignore_path] = (
            original.rstrip("\n") + ("\n\n" if original else "")
            + "# Playwright generated diagnostics\n" + "\n".join(missing) + "\n"
        )
    return changes


def atomic_write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="\n", dir=path.parent, delete=False
        ) as handle:
            handle.write(text)
            tmp = Path(handle.name)
        os.replace(tmp, path)
        tmp = None
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()
    try:
        plan = build_plan(root)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"Upgrade stopped before writing: {error}\n")
    try:
        for path, value in sorted(plan.items()):
            print(f"[{'PLAN' if args.dry_run else 'UPDATE'}] {path.relative_to(root)}")
            if not args.dry_run:
                atomic_write(path, value)
    except OSError as error:
        parser.exit(1, f"File write interrupted; inspect git status before retrying: {error}\n")
    print(f"{len(plan)} file(s) {'planned' if args.dry_run else 'updated'}.")
    if not args.dry_run:
        print("Next: install the exact dependencies and Playwright Chromium as shown in README.md.")


if __name__ == "__main__":
    main()

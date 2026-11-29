"""Check the declared identity colors (WCAG relative luminance). No dependencies."""
from pathlib import Path
import re

CSS = Path(__file__).resolve().parents[1] / 'apps/web/src/identity.css'
PAIRS = [
    ('foreground', 'background', 4.5),
    ('card-foreground', 'card', 4.5),
    ('primary-foreground', 'primary', 4.5),
    ('secondary-foreground', 'secondary', 4.5),
    ('muted-foreground', 'background', 4.5),
    ('muted-foreground', 'card', 4.5),
    ('muted-foreground', 'muted', 4.5),
    ('muted-foreground', 'sidebar', 4.5),
    ('accent-foreground', 'accent', 4.5),
    ('success', 'success-bg', 4.5),
    ('warning', 'warning-bg', 4.5),
    ('destructive', 'error-bg', 4.5),
    ('popover-foreground', 'popover', 4.5),
    ('ring', 'card', 3.0),
    ('ring', 'background', 3.0),
    ('ring', 'sidebar', 3.0),
    ('input', 'card', 3.0),
    ('input', 'background', 3.0),
] + [(f'chart-{i}', 'card', 3.0) for i in range(1, 6)]


def tokens(css, selector):
    block = re.search(re.escape(selector) + r'\s*\{([^}]+)\}', css)
    if not block:
        raise ValueError(f'Missing selector {selector}')
    return dict(re.findall(r'--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;', block[1]))


def luminance(color):
    channels = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in channels]
    return sum(x * w for x, w in zip(linear, (0.2126, 0.7152, 0.0722)))


def contrast(first, second):
    hi, lo = sorted([luminance(first), luminance(second)], reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def main():
    css = CSS.read_text(encoding='utf-8')
    light = tokens(css, ':root')
    dark = {**light, **tokens(css, '.dark')}
    failures = []
    for name, palette in [('light', light), ('dark', dark)]:
        for fg, bg, target in PAIRS:
            ratio = contrast(palette[fg], palette[bg])
            passed = ratio >= target
            print(f'[{"PASS" if passed else "FAIL"}] {name}: {fg}/{bg}: {ratio:.2f}:1 (min {target}:1)')
            if not passed:
                failures.append((name, fg, bg))
    if failures:
        raise SystemExit(f'{len(failures)} contrast checks failed.')
    print(f'All {2 * len(PAIRS)} token contrast checks passed. Not a full accessibility audit.')


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""Gera os SVGs da marca do app (assets/brand/) com a arte do ícone do desktop (2026-12-05):
vidro fosco branco-menta, com bastante desfoque, sobre um feixe de luz diagonal dispersado como num
prisma (núcleo branco, franja quente de um lado e fria do outro, abrindo em leque — sem roxo), e a
marca (o balão de chat) em branco por cima, com o traço recortado e sombra suave. É a mesma arte de
ClearChatDesktop/scripts/icons/make-svg.py, recortada para as camadas do celular:

- icon.svg                 quadrado cheio 1024 (iOS aplica a própria máscara; Android antigo)
- adaptive-background.svg  vidro + feixe, sangrando até a borda (a máscara do launcher recorta)
- adaptive-foreground.svg  só a marca, dentro da zona segura de 66%
- splash-icon.svg          o ícone arredondado (abertura do app, sobre a moldura escura)
(adaptive-monochrome.svg não muda: é a silhueta da marca.)

Uso: python3 scripts/brand-svgs.py && scripts/make-icons.sh
"""
import math
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'assets', 'brand')

# Marca (viewBox 24×24): balão de chat + uma linha de texto (o mesmo desenho do desktop e do monocromático).
BUBBLE = (
    'M5 7.5A2.5 2.5 0 0 1 7.5 5h9A2.5 2.5 0 0 1 19 7.5v6a2.5 2.5 0 0 1-2.5 2.5H11'
    'l-3.6 2.7a.6.6 0 0 1-.96-.48V16A2.5 2.5 0 0 1 5 13.5v-6Z'
)
BUBBLE_BOX = (5.0, 5.0, 19.0, 18.92)

SPECTRUM = [
    (0.00, '#ff5a4f'),
    (0.10, '#ff8c2e'),
    (0.24, '#ffc43d'),
    (0.38, '#fff1b8'),
    (0.50, '#ffffff'),
    (0.62, '#c8f3ff'),
    (0.78, '#2ec4ff'),
    (1.00, '#2f6bff'),
]

S = 1024


def squircle(cx: float, cy: float, half: float, n: float = 4.6, steps: int = 720) -> str:
    pts = []
    for i in range(steps):
        t = 2 * math.pi * i / steps
        c, s = math.cos(t), math.sin(t)
        x = cx + half * math.copysign(abs(c) ** (2 / n), c)
        y = cy + half * math.copysign(abs(s) ** (2 / n), s)
        pts.append(f'{x:.2f} {y:.2f}')
    return 'M' + ' L'.join(pts) + ' Z'


def glass_defs(vis: float, band_frac=0.40, blur_frac=0.040, spread=0.25) -> tuple[str, str]:
    """Defs e camadas do vidro com o feixe. `vis` = largura da área visível (a "placa" do ícone):
    o feixe, o desfoque e o brilho são proporcionais a ela, como no mestre do desktop."""
    cx = cy = S / 2
    half = vis / 2
    top, left = cy - half, cx - half
    band_w = vis * band_frac
    band_l = S * 2.4
    w_in = band_w * spread
    hl, hw, hi = band_l / 2, band_w / 2, w_in / 2
    wedge = f'M{-hl:.1f} {-hi:.1f} L{hl:.1f} {-hw:.1f} L{hl:.1f} {hw:.1f} L{-hl:.1f} {hi:.1f} Z'
    stops = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in SPECTRUM)
    defs = f'''
    <linearGradient id="glass" x1="{left:.1f}" y1="{top:.1f}" x2="{left + vis:.1f}" y2="{top + vis:.1f}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fbfffd"/>
      <stop offset="0.55" stop-color="#eef8f3"/>
      <stop offset="1" stop-color="#dcefe6"/>
    </linearGradient>
    <linearGradient id="spectrum" x1="0" y1="{-band_w / 2:.1f}" x2="0" y2="{band_w / 2:.1f}" gradientUnits="userSpaceOnUse">{stops}</linearGradient>
    <filter id="frost" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="{vis * blur_frac:.1f}"/>
    </filter>
    <radialGradient id="sheen" cx="{cx - half * 0.25:.1f}" cy="{top + half * 0.05:.1f}" r="{half * 1.15:.1f}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.75"/>
      <stop offset="0.45" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="depth" x1="0" y1="{top:.1f}" x2="0" y2="{top + vis:.1f}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#1d6b52" stop-opacity="0"/>
      <stop offset="1" stop-color="#1d6b52" stop-opacity="0.22"/>
    </linearGradient>'''
    layers = f'''
    <rect width="{S}" height="{S}" fill="url(#glass)"/>
    <g filter="url(#frost)">
      <g transform="translate({cx:.1f} {cy:.1f}) rotate(-40)">
        <path d="{wedge}" fill="url(#spectrum)"/>
      </g>
    </g>
    <rect width="{S}" height="{S}" fill="#f1fbf6" opacity="0.16"/>
    <rect width="{S}" height="{S}" fill="url(#depth)"/>
    <rect width="{S}" height="{S}" fill="url(#sheen)"/>'''
    return defs, layers


def mark(width: float, line_w: float = 1.6, shadow: float = 0.30) -> tuple[str, str]:
    """A marca branca centrada (largura do balão = `width` px), com o traço recortado."""
    x0, y0, x1, y1 = BUBBLE_BOX
    scale = width / (x1 - x0)
    bx = S / 2 - scale * (x0 + x1) / 2
    by = S / 2 - scale * (y0 + y1) / 2 + width * 0.018
    defs = f'''
    <filter id="logoShadow" x="-30%" y="-30%" width="160%" height="170%">
      <feDropShadow dx="0" dy="0.45" stdDeviation="0.55" flood-color="#0c3b2c" flood-opacity="{shadow}"/>
    </filter>
    <mask id="mark" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
      <path d="{BUBBLE}" fill="#ffffff"/>
      <path d="M9 10.5h6" stroke="#000000" stroke-width="{line_w}" stroke-linecap="round"/>
    </mask>'''
    body = f'''
  <g transform="translate({bx:.2f} {by:.2f}) scale({scale:.4f})" filter="url(#logoShadow)">
    <rect width="24" height="24" fill="#ffffff" mask="url(#mark)"/>
  </g>'''
    return defs, body


def svg(title: str, defs: str, body: str) -> str:
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 {S} {S}">
  <title>{title}</title>
  <defs>{defs}
  </defs>{body}
</svg>
'''


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    # Ícone cheio (iOS recorta com o próprio squircle; a arte ocupa o quadrado todo)
    gd, gl = glass_defs(S)
    md, mb = mark(S * 0.56)
    write('icon.svg', svg('ClearChat — ícone (quadrado cheio)', gd + md, f'\n  <g>{gl}\n  </g>{mb}'))

    # Adaptativo: a área visível típica é o círculo/squircle de ~66–72% do centro → a arte é medida
    # por ela; o fundo sangra até a borda (o launcher recorta e pode deslocar no parallax)
    vis = S * 0.69
    gd, gl = glass_defs(vis)
    write('adaptive-background.svg', svg('ClearChat — fundo do ícone adaptativo', gd, f'\n  <g>{gl}\n  </g>'))
    md, mb = mark(vis * 0.56)
    write('adaptive-foreground.svg', svg('ClearChat — frente do ícone adaptativo (zona segura de 66%)', md, mb))

    # Abertura: o ícone arredondado (como o favicon do desktop), com transparência fora do squircle
    gd, gl = glass_defs(S)
    md, mb = mark(S * 0.60, line_w=1.8)
    clip = f'\n    <clipPath id="clip"><path d="{squircle(S / 2, S / 2, S / 2)}"/></clipPath>'
    write(
        'splash-icon.svg',
        svg('ClearChat — abertura', gd + md + clip, f'\n  <g clip-path="url(#clip)">{gl}\n  </g>{mb}'),
    )


def write(name: str, text: str) -> None:
    with open(os.path.join(OUT, name), 'w') as f:
        f.write(text)
    print('assets/brand/' + name)


if __name__ == '__main__':
    main()

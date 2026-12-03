// 轻城市（Light City）无损印刷级 SVG 图层导出与预览 viewBox 计算

import { LightCitySettings } from '../types';
import {
  getLightCityPalette,
  getLightCityWorldBounds,
  getPrecomputedBundle,
  resolveLightCityRoadMetrics,
  shouldFeatherLightCityEdges
} from './lightCityCanvas';

const r1 = (n: number) => Math.round(n * 10) / 10;

function flatToSvgPath(flat: number[], closed = false): string {
  if (flat.length < 4) return '';
  const parts: string[] = [`M ${r1(flat[0])} ${r1(flat[1])}`];
  for (let i = 2; i < flat.length; i += 2) {
    parts.push(`L ${r1(flat[i])} ${r1(flat[i + 1])}`);
  }
  if (closed) parts.push('Z');
  return parts.join(' ');
}

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}


export function getLightCityPreviewViewBox(lightCity: LightCitySettings | undefined): string {
  const b = getLightCityWorldBounds(lightCity);
  if (!b) return '-60 -130 1640 1200';
  const vx = Math.round(b.cx - b.width * 0.44);
  const vy = Math.round(b.cy - b.height * 0.42);
  const vw = Math.max(200, Math.round(b.width * 0.88));
  const vh = Math.max(150, Math.round(b.height * 0.84));
  return `${vx} ${vy} ${vw} ${vh}`;
}

/**
 * 为无损 SVG 导出构建轻城市矢量图层节点字符串
 */
export function buildLightCitySvgLayer(lightCity: LightCitySettings | undefined, isDark = false): string {
  if (!lightCity || !lightCity.features.length) return '';
  const pal = getLightCityPalette(isDark);
  const vis = lightCity.layerVisibility;
  const feathered = shouldFeatherLightCityEdges(lightCity);
  const bundle = getPrecomputedBundle(lightCity.features);
  const zonesOut: string[] = [];
  const waterBanksOut: string[] = [];
  const waterFillsOut: string[] = [];
  const islandsOut: string[] = [];
  const roadOutersOut: string[] = [];
  const roadInnersOut: string[] = [];
  const labelsOut: string[] = [];

  lightCity.features.forEach((f) => {
    if (f.type === 'zone') {
      if (f.kind === 'island') {
        if (!vis.water && !vis.zones) return;
        const d = flatToSvgPath(bundle.sampledById.get(f.id) || [], true);
        if (d) {
          islandsOut.push(`<path d="${d}" fill="${pal.islandFill}" stroke="${pal.islandStroke}" stroke-width="1.5" stroke-linejoin="round" />`);
        }
        return;
      }
      // 伦敦等实景模式采用无底框纸面融合，跳过人工大椭圆城区底板
      if (feathered && f.kind === 'urban') return;
      if (!vis.zones) return;
      const d = flatToSvgPath(bundle.sampledById.get(f.id) || [], true);
      if (!d) return;
      const fill = f.kind === 'park' ? pal.parkFill : pal.urbanFill;
      const stroke = f.kind === 'park' ? pal.parkStroke : pal.urbanStroke;
      zonesOut.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round" />`);
    } else if (f.type === 'waterArea') {
      if (!vis.water) return;
      const d = flatToSvgPath(bundle.sampledById.get(f.id) || [], true);
      if (d) {
        waterBanksOut.push(`<path d="${d}" fill="${pal.waterBank}" stroke="${pal.waterBank}" stroke-width="2.6" stroke-linejoin="round" />`);
        waterFillsOut.push(`<path d="${d}" fill="${pal.waterFill}" stroke="none" />`);
      }
    } else if (f.type === 'river') {
      if (!vis.water) return;
      const d = flatToSvgPath(bundle.sampledById.get(f.id) || [], false);
      if (d) {
        const bankAdd = f.width < 12 ? 2 : 3;
        waterBanksOut.push(
          `<path d="${d}" fill="none" stroke="${pal.waterBank}" stroke-width="${r1(f.width + bankAdd)}" stroke-linecap="round" stroke-linejoin="round" />`
        );
        waterFillsOut.push(
          `<path d="${d}" fill="none" stroke="${pal.waterFill}" stroke-width="${r1(f.width)}" stroke-linecap="round" stroke-linejoin="round" />`
        );
      }
    } else if (f.type === 'road') {
      if (!vis.roads) return;
      const d = flatToSvgPath(bundle.sampledById.get(f.id) || [], Boolean(f.closed));
      if (d) {
        const m = resolveLightCityRoadMetrics(f.kind, f.points.length, pal);
        roadOutersOut.push(
          `<path d="${d}" fill="none" stroke="${m.outerColor}" stroke-width="${m.outerW}" stroke-linecap="round" stroke-linejoin="round" />`
        );
        roadInnersOut.push(
          `<path d="${d}" fill="none" stroke="${m.innerColor}" stroke-width="${m.innerW}" stroke-linecap="round" stroke-linejoin="round" />`
        );
      }
    } else if (f.type === 'label') {
      if (!vis.labels) return;
      const fontSize = f.kind === 'district' ? 19 : f.kind === 'water' ? 14 : 14.5;
      const fill =
        f.kind === 'district'
          ? pal.labelDistrict
          : f.kind === 'water'
            ? pal.labelWater
            : pal.labelSubdistrict;
      const fontStyle = f.kind === 'water' ? ' font-style="italic"' : '';
      labelsOut.push(
        `<text x="${r1(f.x)}" y="${r1(f.y)}" text-anchor="middle" dominant-baseline="central" font-size="${fontSize}" font-weight="700" letter-spacing="2.5"${fontStyle} fill="${fill}">${escapeXml(f.text)}</text>`
      );
    }
  });

  let maskDefs = '';
  let maskAttr = '';
  let innerWrapOpen = '';
  let innerWrapClose = '';
  if (feathered) {
    const uid = Math.abs(lightCity.seed || 1) % 100000;
    const hGradId = `lc_fade_h_${uid}`;
    const vGradId = `lc_fade_v_${uid}`;
    const hMaskId = `lc_fade_mask_${uid}`;
    const vMaskId = `lc_fade_vmask_${uid}`;
    const { minX, minY, width, height } = bundle.bounds;
    maskDefs = `<defs>
      <linearGradient id="${hGradId}" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
        <stop offset="4%" stop-color="#ffffff" stop-opacity="0.22" />
        <stop offset="9%" stop-color="#ffffff" stop-opacity="0.68" />
        <stop offset="14%" stop-color="#ffffff" stop-opacity="1" />
        <stop offset="86%" stop-color="#ffffff" stop-opacity="1" />
        <stop offset="91%" stop-color="#ffffff" stop-opacity="0.68" />
        <stop offset="96%" stop-color="#ffffff" stop-opacity="0.22" />
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
      </linearGradient>
      <linearGradient id="${vGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
        <stop offset="4%" stop-color="#ffffff" stop-opacity="0.22" />
        <stop offset="9%" stop-color="#ffffff" stop-opacity="0.68" />
        <stop offset="14%" stop-color="#ffffff" stop-opacity="1" />
        <stop offset="86%" stop-color="#ffffff" stop-opacity="1" />
        <stop offset="91%" stop-color="#ffffff" stop-opacity="0.68" />
        <stop offset="96%" stop-color="#ffffff" stop-opacity="0.22" />
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
      </linearGradient>
      <mask id="${hMaskId}" maskUnits="userSpaceOnUse" x="${minX}" y="${minY}" width="${width}" height="${height}">
        <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="url(#${hGradId})" />
      </mask>
      <mask id="${vMaskId}" maskUnits="userSpaceOnUse" x="${minX}" y="${minY}" width="${width}" height="${height}">
        <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="url(#${vGradId})" />
      </mask>
    </defs>\n    `;
    maskAttr = ` mask="url(#${hMaskId})"`;
    innerWrapOpen = `<g mask="url(#${vMaskId})">\n      `;
    innerWrapClose = `\n    </g>`;
  }

  return `<g id="light-city-basemap" opacity="${r1(lightCity.opacity ?? 1)}"${maskAttr}>\n    ${maskDefs}${innerWrapOpen}${[
    ...(feathered ? [] : zonesOut),
    ...waterBanksOut,
    ...waterFillsOut,
    ...islandsOut,
    ...(feathered ? zonesOut : []),
    ...roadOutersOut,
    ...roadInnersOut,
    ...labelsOut
  ].join('\n    ')}${innerWrapClose}\n  </g>`;
}


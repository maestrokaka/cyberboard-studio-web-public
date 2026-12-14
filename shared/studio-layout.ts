export const studioLayouts = ['spatial-v1', 'floating-v2'] as const;
export type StudioLayout = (typeof studioLayouts)[number];

const layoutScripts: Record<StudioLayout, readonly string[]> = {
  'spatial-v1': ['spatial-v1.js'],
  'floating-v2': ['floating-v2-tools.js?web=139de232b6093942', 'floating-v2.js'],
};

const layoutStyles: Record<StudioLayout, string> = {
  'spatial-v1': 'spatial-v1.css',
  'floating-v2': 'floating-v2.css?web=6222f499a53d6de4',
};

export function isStudioLayout(value: string | null): value is StudioLayout {
  return studioLayouts.some(layout => layout === value);
}

export function renderStudioLayout(html: string, layout: StudioLayout, hosted = false): string {
  const scope = hosted ? ' data-studio-workspace-scope="hosted"' : '';
  const page = html
    .replace('<html ', `<html data-studio-layout="${layout}"${scope} `)
    .replace('</head>', `<link rel="stylesheet" href="${layoutStyles[layout]}"></head>`)
    .replace(/\/stage3d\.js\?web=[a-f\d]+/, `/stage3d-${layout}.js`)
    .replace('</body>', layoutScripts[layout].map(script => `<script src="${script}"></script>`).join('') + '</body>');

  if (layout === 'floating-v2') {
    return page
      .replace(/\/r6-miami-305\/view\.js\?web=[a-f\d]+/, '/r6-miami-305/view-floating-v2.js')
      .replace('/underside.webp', '/underside-floating-v2.webp');
  }
  return page;
}

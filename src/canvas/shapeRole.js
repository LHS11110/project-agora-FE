/**
 * Custom UI roles stored on `kind: 'shape'` canvas objects.
 *
 * Some roles (`agent-rules`, `code-viz`) encode their discriminator in the
 * backend-whitelisted `format` field rather than `runtimeRole` so creation and
 * updates pass strict broker field validation without requiring a backend deploy.
 */
export function shapeCustomRole(item) {
  if (!item) return '';
  if (item.runtimeRole) return String(item.runtimeRole);
  if (item.kind === 'shape' && ['agent-rules', 'code-viz', 'agent-flow'].includes(item.format)) return item.format;
  return '';
}

export const hasCustomShapeRole = item => Boolean(shapeCustomRole(item));

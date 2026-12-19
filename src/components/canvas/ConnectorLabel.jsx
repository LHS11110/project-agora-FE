import RenderedContent from '../../canvas/content/RenderedContent.jsx';
import { readObjectStyle } from '../../canvas/styling/objectStyleModel.js';
import { connectorMidpoint } from '../../canvas/connectors/connectorLabels.js';
import './connector-label.css';
export default function ConnectorLabel({ item, geometry, offsetX, offsetY }) {
  if (!item.label || !geometry?.curvePoints?.length) return null;
  const point = connectorMidpoint(geometry.curvePoints);
  const style = readObjectStyle(item);
  const ls = style.connector?.labelStyle || {};
  const typo = style.typography?.explicit ? style.typography : null;
  const labelColor = ls.color || typo?.textColor;
  const labelCss = {
    left: point.x - offsetX,
    top: point.y - offsetY,
    ...(ls.background ? { background: ls.background } : {}),
    ...(labelColor ? { color: labelColor } : {}),
    ...(ls.borderColor ? { borderColor: ls.borderColor } : {}),
    ...(ls.pill === false ? { borderRadius: '4px' } : { borderRadius: '999px' }),
    ...(typo?.fontFamily ? { fontFamily: typo.fontFamily } : {}),
    ...(typo && typo.fontWeight !== 400 ? { fontWeight: typo.fontWeight } : {}),
    ...(typo?.letterSpacing ? { letterSpacing: `${typo.letterSpacing}px` } : {}),
    ...(typo ? { lineHeight: typo.lineHeight, textAlign: typo.textAlign } : {}),
  };
  return <div className="connector-name-label" style={labelCss}><RenderedContent value={item.label} mode={item.labelMode || 'markdown'} /></div>;
}

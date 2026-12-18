import { imageSpec, isBuildSource, parseEnv, validateImage } from './containerModel.js';

export function deploymentRequest(objectId, operation, state, replicas, item, image) {
  if (operation === 'status') return { objectId, operation };
  if (!['apply','scale','restart','delete'].includes(operation)) throw Error('Unknown deployment operation');
  if (typeof state?.version !== 'string' || state.phase === 'deleting' || (operation !== 'apply' && !state.version)) {
    throw Error('Refresh deployment status before making changes');
  }
  const body = { objectId, operation, version: state.version };
  if (operation === 'scale' || operation === 'apply') {
    if (!Number.isInteger(replicas) || replicas < 0 || replicas > 12) throw RangeError('0–12');
    body.replicas = replicas;
  }
  if (operation === 'apply') {
    if (!image || isBuildSource(image) || image.imageSource === 'dockerfile' || validateImage(image)) throw Error('Registry image required');
    body.image = imageSpec(image).reference;
    body.command = item.containerCommand || '';
    body.env = parseEnv(item.containerEnv);
  }
  return body;
}

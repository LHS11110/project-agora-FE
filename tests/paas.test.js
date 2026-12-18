import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCreatedObject } from '../src/canvas/objectCreation.js'
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js'
import { createContainerLinks } from '../src/canvas/containers/containerModel.js'

test('canvas PaaS creation, manifest and bidirectional image links', () => {
  const create = tool => buildCreatedObject(tool, { x: .5, y: .5 }, { permission: 'default' }).item
  const app = create('paas-app'), image = create('container-image')
  assert.equal(app.paasRoute, 8088)
  const manifest = exportManifest({ app })
  assert.doesNotThrow(() => planManifest(manifest, {}))
  assert.throws(() => planManifest({ ...manifest, items: { app: { ...app, paasMemory: 1 } } }, {}))
  for (const [from,to] of [['app','image'],['image','app']]) {
    const links = createContainerLinks().update({ app, image, edge: { kind: 'connector', from, to } })
    assert.equal(links.get('app')[0].item, image)
  }
})

import test from 'node:test';
import assert from 'node:assert/strict';
import '@automerge/automerge';
import {
  BOX_CREATION_TOOLS,
  buildCreatedObject,
  computeDraggedCreationRect,
  isBoxCreationTool,
} from '../src/canvas/objectCreation.js';
import { CANVAS_ITEM_FIELDS, exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { CANVAS_SPACE } from '../src/canvas/canvasSpace.js';
import { sanitizeGroupMembers } from '../src/canvas/userGroups/userGroupModel.js';

test('computeDraggedCreationRect normalizes drag direction, Shift-square lock, and per-tool minimums', () => {
  const forward = computeDraggedCreationRect({ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.5 }, CANVAS_SPACE, { tool: 'shape' });
  assert.ok(Math.abs(forward.x - 0.1) < 1e-9);
  assert.ok(Math.abs(forward.y - 0.2) < 1e-9);
  assert.ok(Math.abs(forward.width - 0.3) < 1e-9);
  assert.ok(Math.abs(forward.height - 0.3) < 1e-9);

  // Dragging bottom-right to top-left normalizes origin and positive dimensions.
  const reverse = computeDraggedCreationRect({ x: 0.5, y: 0.6 }, { x: 0.25, y: 0.3 }, CANVAS_SPACE, { tool: 'table' });
  assert.ok(Math.abs(reverse.x - 0.25) < 1e-9);
  assert.ok(Math.abs(reverse.y - 0.3) < 1e-9);
  assert.ok(Math.abs(reverse.width - 0.25) < 1e-9);
  assert.ok(Math.abs(reverse.height - 0.3) < 1e-9);

  // Shift keeps square pixel dimensions in boardSpace.
  const squared = computeDraggedCreationRect({ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.25 }, CANVAS_SPACE, { tool: 'shape', keepSquare: true });
  assert.ok(Math.abs(squared.width * CANVAS_SPACE.width - squared.height * CANVAS_SPACE.height) < 1e-6);

  // Tiny drag is clamped to minimum pixel floor per tool category.
  const tinyShape = computeDraggedCreationRect({ x: 0.3, y: 0.3 }, { x: 0.301, y: 0.301 }, CANVAS_SPACE, { tool: 'shape' });
  assert.ok(tinyShape.width * CANVAS_SPACE.width >= 8 - 1e-6);
  assert.ok(tinyShape.height * CANVAS_SPACE.height >= 8 - 1e-6);

  const tinyTable = computeDraggedCreationRect({ x: 0.3, y: 0.3 }, { x: 0.301, y: 0.301 }, CANVAS_SPACE, { tool: 'table' });
  assert.ok(tinyTable.width * CANVAS_SPACE.width >= 80 - 1e-6);
  assert.ok(tinyTable.height * CANVAS_SPACE.height >= 48 - 1e-6);
});

test('buildCreatedObject supports both click and drag creation for all boxed canvas tools', () => {
  const ctx = {
    boardSize: CANVAS_SPACE,
    permission: 'default',
    user: { user_id: 7, nickname: 'Tester', tag_number: 1 },
    tableConfig: { rows: 3, columns: 4, width: 40, height: 30 },
    shapeType: 'rectangle',
    shapeCornerStyle: 'rounded',
    shapeFillColor: '#eef3ee',
    noteColor: '#f6edcf',
  };

  for (const tool of BOX_CREATION_TOOLS) {
    assert.equal(isBoxCreationTool(tool), true);
    if (tool === 'link') continue;

    const clicked = buildCreatedObject(tool, { dragged: false, point: { x: 0.5, y: 0.5 } }, ctx);
    assert.ok(clicked.item, `${tool}: click builds item`);
    assert.ok(Number.isFinite(clicked.item.x) && Number.isFinite(clicked.item.y));
    assert.ok(clicked.item.width > 0);

    const draggedRect = { dragged: true, x: 0.15, y: 0.2, width: 0.45, height: 0.35 };
    const dragged = buildCreatedObject(tool, draggedRect, ctx);
    assert.ok(dragged.item, `${tool}: drag builds item`);
    assert.equal(dragged.item.x, 0.15, `${tool}: drag x`);
    assert.equal(dragged.item.y, 0.2, `${tool}: drag y`);
    assert.equal(dragged.item.width, 0.45, `${tool}: drag width`);
    assert.equal(dragged.item.height, 0.35, `${tool}: drag height`);
  }

  // Click leaves auto-height unset on free-growing text/note/code/math while drag locks explicit box height.
  for (const tool of ['text', 'markdown', 'note', 'code', 'math']) {
    const clicked = buildCreatedObject(tool, { dragged: false, point: { x: 0.5, y: 0.5 } }, ctx);
    assert.equal(clicked.item.height, undefined, `${tool}: click preserves auto-height`);
    const dragged = buildCreatedObject(tool, { dragged: true, x: 0.1, y: 0.1, width: 0.3, height: 0.25 }, ctx);
    assert.equal(dragged.item.height, 0.25, `${tool}: drag stores explicit height`);
    assert.equal(dragged.startEditing, true);
  }
});

test('all created objects emit only CANVAS_ITEM_FIELDS and pass manifest validation', () => {
  const ctx = {
    boardSize: CANVAS_SPACE,
    permission: 'default',
    user: { user_id: '7', nickname: 'Tester', tag_number: '1', profile_image: 'https://external.example/avatar.png' },
    userGroupTemplate: {
      groupTitle: '팀 그룹',
      groupColor: '#7c5ce6',
      members: [
        { user_id: '7', nickname: 'Tester', tag_number: '1', profile_image: 'https://external.example/avatar.png' },
        { user_id: null, nickname: 'Ghost', tag_number: 2 },
      ],
    },
    shapeType: 'arrow',
    shapeArrowHeadSize: 16,
  };

  for (const tool of BOX_CREATION_TOOLS) {
    if (tool === 'link') continue;
    const { item } = buildCreatedObject(tool, { dragged: false, point: { x: 0.5, y: 0.5 } }, ctx);
    const unknownFields = Object.keys(item).filter(field => !CANVAS_ITEM_FIELDS.has(field));
    assert.deepEqual(unknownFields, [], `${tool}: must not emit unknown fields (${unknownFields.join(', ')})`);
    const manifest = exportManifest({ [`item-${tool}`]: item });
    assert.doesNotThrow(() => planManifest(manifest, {}, 'default'), `${tool}: manifest plan succeeds`);
  }

  const arrow = buildCreatedObject('shape', { dragged: false, point: { x: 0.5, y: 0.5 } }, ctx).item;
  assert.equal(arrow.headSize, 16);
  assert.equal('shapeArrowHeadSize' in arrow, false);

  const sanitized = sanitizeGroupMembers([
    { user_id: '42', nickname: 'Kim', tag_number: '3', profile_image: 'https://oauth.invalid/p.jpg', borderColor: 'bad' },
    { user_id: 0, nickname: 'Invalid', tag_number: 0 },
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].user_id, 42);
  assert.equal(sanitized[0].tag_number, 3);
  assert.equal(sanitized[0].profile_image, '/api/users/profile-images/42');
  assert.match(sanitized[0].borderColor, /^#[0-9a-f]{6}$/i);
});

test('all created objects emit only broker-whitelisted wire fields and runtime roles', () => {
  // Exact field and runtimeRole whitelist enforced by agora-cpp CanvasBrokerOperations.hpp.
  const BROKER_FIELDS = new Set([
    'circuit','paasPort','paasRoute','paasMemory','paasInstances','paasEnv',
    'assemblyLanguage','assemblyOrders','assemblyProduct','conveyorSpeed','layoutMode','layoutColumns','layoutGap','layoutFit',
    'containerName','containerCommand','containerEnv','containerState',
    'imageSource','imageName','dockerfile','imageState',
    'networkName','networkCidr','routerNat','lbAlgorithm','lbPorts','lbHealth','aclDefault','aclRules','networkState',
    'kubeName','kubeCommand','kubeEnv','kubeReplicas','kubePort','kubeTargetPort','kubeState',
    'timerDuration','timerRemaining','timerDeadline',
    'frameId','frameRoles','frameEnv','animationPriority','frameOrder','frameLinkPriority',
    'portfolioCursor','animation','animationPlayback','portfolioPages','portfolioDescription',
    'projectType','projectBoard','projectIssueType','projectStatus','projectRequestedStatus','projectAssignee','projectPriority','projectStart','projectDue','projectParent','projectDependencies','projectSprint','projectPoints','projectRank','projectHistory','projectConfig',
    'notebookCells','notebookResults','notebookCellIds','notebookId','notebookCell','notebookResult',
    'valueType','valueNumber','valueMin','valueMax','valueStep','valueText','valueOptions',
    'pdfPage','mediaState','mediaLoop','runtimeState',
    'questionType','questionPrompt','questionOptions','questionAnswer','questionSubmitted','questionMaxScore','questionScore','questionFeedback','questionVersion','questionGradedVersion',
    'kind','text','code','formula','format','filename','language','shapeType','visualStyle','volumeStyle','chartType','color','fill','permission','groupId','src','url','title','mediaType','from','to','fromPort','toPort','startHead','endHead','brush','embedUrl','videoId','renderMode','label','labelMode','groupTitle','thumbnail','cornerStyle','runtimeRole','runtimeResults',
    'shadowBlur','shadowOpacity','shadowOffsetX','shadowOffsetY','depth','x','y','width','height','rotation','fontSize','strokeWidth','bend','opacity','contentScale','contentScaleX','contentScaleY','bendPointCount','headSize','vertexCount','fillOpacity','sketchFillOpacity',
    'points','rows','columns','simulatePressure','complete','strokeEnabled','shadowEnabled','locked','imageFrameEnabled','bendPoints','waypoints',
    'cadShapes','cadView','members','channelType','name','order','categoryId',
    'ideTitle','ideRootPath','ideOpenPath','ideOpenTabs',
    'desktopMode','desktopSession','desktopResolution',
    'graphMode','graphExpressions','graphView','automerge_snapshot','automerge_changes',
  ]);
  const BROKER_RUNTIME_ROLES = new Set([
    'executor','output','terminal','desktop','notebook','notebook-cell','timer','ide','logic-lab','graph','cad-3d',
    'paas-app','container','container-image','network-switch','network-router','network-lb','network-acl',
    'kube-deployment','kube-service','kube-pod','assembler','storage-bin','conveyor','placer',
  ]);

  const ctx = {
    boardSize: CANVAS_SPACE,
    permission: ['default'],
    user: { user_id: 7, nickname: 'Tester', tag_number: 1 },
  };
  for (const tool of BOX_CREATION_TOOLS) {
    if (tool === 'link') continue;
    for (const placement of [{ dragged: false, point: { x: 0.5, y: 0.5 } }, { dragged: true, x: 0.2, y: 0.2, width: 0.4, height: 0.3 }]) {
      const { item } = buildCreatedObject(tool, placement, ctx);
      const illegalFields = Object.keys(item).filter(field => !BROKER_FIELDS.has(field));
      assert.deepEqual(illegalFields, [], `${tool}: must not emit non-broker fields (${illegalFields.join(', ')})`);
      if (item.runtimeRole !== undefined) {
        assert.ok(BROKER_RUNTIME_ROLES.has(item.runtimeRole), `${tool}: runtimeRole "${item.runtimeRole}" must be accepted by broker`);
      }
    }
  }
});

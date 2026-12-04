import { expect, test } from '@playwright/test';
import { baseURL, BridgeClient } from './bridge-client';
import { worldToScreen } from '../../packages/canvas-core/src/camera';

test('canvas API and embedded core agree through an authorized bridge', async ({request}) => {
  const url = baseURL + '/api/interop/v2/canvas/';
  const camera = {x:13, y:-7, zoom:2.5};
  const point = {x:-4, y:8};
  expect((await request.post(url+'world-to-screen', {data:{camera,point}})).status()).toBe(401);
  const bridge = await new BridgeClient(request).connect();
  const toScreen = await request.post(url+'world-to-screen', {headers:bridge.headers, data:{camera,point}});
  expect(toScreen.status()).toBe(200);
  const screen = await toScreen.json();
  expect(screen).toEqual(worldToScreen(camera,point));
  const inverse = await request.post(url+'screen-to-world', {headers:bridge.headers, data:{camera,point:screen}});
  expect(await inverse.json()).toEqual(point);
  const invalid = await request.post(url+'screen-to-world', {headers:bridge.headers, data:{camera:{...camera,zoom:0},point}});
  expect(invalid.status()).toBe(400);
});

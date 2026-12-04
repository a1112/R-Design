import type { Express } from 'express';
import { screenToWorld, worldToScreen } from '../../../packages/canvas-core/src/camera.js';
import { z } from 'zod';

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const input = z.object({ point, camera: point.extend({ zoom: z.number().positive().finite() }) }).strict();

export function mountCanvasControl(app: Express) {
  for (const [path, transform] of [
    ['world-to-screen', worldToScreen], ['screen-to-world', screenToWorld],
  ] as const) {
    app.post('/api/interop/v2/canvas/' + path, (req, res) => {
      const parsed = input.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ code: 'INVALID_COORDINATES' });
      const result = transform(parsed.data.camera, parsed.data.point);
      if (!Number.isFinite(result.x) || !Number.isFinite(result.y)) {
        return res.status(422).json({ code: 'COORDINATE_OVERFLOW' });
      }
      return res.json(result);
    });
  }
}

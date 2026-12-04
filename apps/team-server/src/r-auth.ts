import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';

interface ProjectKit {
  routes(request: IncomingMessage, response: ServerResponse): boolean;
  session(request: IncomingMessage): Promise<{ issuer: string; subject: string } | null>;
  logoutSession(request: IncomingMessage): Promise<void>;
}

export interface TeamRAuth extends ProjectKit {
  origin: string;
  issuer: string;
  bindings: ReadonlyMap<string, string>;
  mobile: boolean;
}

export async function teamRAuth(env: NodeJS.ProcessEnv = process.env): Promise<TeamRAuth | undefined> {
  const directory = env.R_AUTH_PROJECT_KIT;
  if (!directory) return undefined;
  if (!isAbsolute(directory)) throw new Error('R_AUTH_PROJECT_KIT must be an absolute path');
  const project = JSON.parse(readFileSync(join(directory, 'project.json'), 'utf8'));
  const callback = new URL(project.redirect_uri);
  if (callback.protocol !== 'https:' || callback.pathname !== '/_r-auth/callback' || project.client_id !== 'r-design-team') {
    throw new Error('R-Design R-Auth project kit does not match the required registration');
  }
  const values: unknown = JSON.parse(env.R_AUTH_USER_BINDINGS_JSON ?? '{}');
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error('R_AUTH_USER_BINDINGS_JSON must map subjects to existing user UUIDs');
  }
  const bindings = new Map<string, string>();
  const ids = new Set<string>();
  for (const [subject, userId] of Object.entries(values)) {
    if (!subject.length || subject.length > 255 || /[\u0000-\u001f\u007f]/.test(subject) ||
        typeof userId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(userId) || ids.has(userId)) {
      throw new Error('R_AUTH_USER_BINDINGS_JSON must map subjects uniquely to existing user UUIDs');
    }
    bindings.set(subject, userId);
    ids.add(userId);
  }
  const openKit = createRequire(import.meta.url)(join(directory, 'business.cjs')) as (clientId: string) => Promise<ProjectKit>;
  const kit = await openKit('r-design-team');
  return { ...kit, origin: callback.origin, issuer: project.issuer, bindings, mobile: env.R_AUTH_DEVICE_LOGIN === 'true' };
}

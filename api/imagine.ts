import { handleImagine } from '../server/imagine/handler.js';

/** Imagine: see server/imagine/handler.ts. Off unless IMAGINE_ENABLED is 'true'. */
export function GET(request: Request) {
  return handleImagine(request, process.env);
}
export function POST(request: Request) {
  return handleImagine(request, process.env);
}

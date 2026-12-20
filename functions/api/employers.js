// Employer connections for Easy Apply.
// GET    /api/employers                     → your connections (the site owner sees everyone's)
// POST   /api/employers {provider, board, company, contact, key}   → connect (waits for approval)
// POST   /api/employers {action: approve|pause|resume|key, id, key?} → manage a connection
// DELETE /api/employers?id=…                → remove a connection
import { json, fail, readJson, uid, rateOk, now, logEvent } from "../_lib/core.js";
import { PROVIDERS, okBoard, sealKey, encryptionReady, boardJobs, boardInfo, linkPublic } from "../_lib/employers.js";
import { detectAts, isPublicUrl } from "./detect-careers.js";

const isOwner = (data) => data.user?.role === "owner";
// Keys are pasted from emails and settings pages: drop quotes, a "Basic " prefix and stray spaces.
const cleanKey = (s) => String(s || "").trim().replace(/^(basic|bearer)\s+/i, "").replace(/^["'`]+|["'`]+$/g, "").replace(/\s+/g, "");
const cleanText = (s, n) => String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);

export async function onRequestGet({ env, data }) {
  const admin = isOwner(data),
    { results } = admin
      ? await env.DB.prepare("SELECT l.*, u.email AS owner_email FROM employer_links l LEFT JOIN users u ON u.id = l.owner_id ORDER BY l.status = 'pending' DESC, l.created_at DESC LIMIT 500").all()
      : await env.DB.prepare("SELECT * FROM employer_links WHERE owner_id = ? ORDER BY created_at DESC").bind(data.user.id).all();
  return json({
    ready: await encryptionReady(env),
    providers: PROVIDERS,
    admin,
    links: results.map((l) => linkPublic(l, { admin, mine: l.owner_id === data.user.id })),
  });
}

export async function onRequestPost({ request, env, data }) {
  const { body, error } = await readJson(request, 8000);
  if (error) return error;
  const db = env.DB,
    me = data.user;
  // Step 1 of connecting: find the hiring system and board from a careers page or job link.
  if (body.action === "detect") {
    if (!(await rateOk(db, "employer-detect:" + me.id, 60, 3600))) return fail("rate_limited", 429);
    let target;
    try {
      const raw = String(body.url || "").trim().slice(0, 500);
      target = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return fail("bad_url");
    }
    if (!isPublicUrl(target)) return fail("bad_url");
    let found;
    try {
      found = await detectAts(target);
    } catch {
      return fail("page_unreachable", 400);
    }
    if (!found) return json({ found: null });
    if (found.unsupported || !PROVIDERS[found.ats]) return json({ found: { unsupported: found.unsupported || ({ ashby: "Ashby", smartrecruiters: "SmartRecruiters", workable: "Workable", recruitee: "Recruitee" }[found.ats] || found.ats) } });
    if (!okBoard(found.slug)) return json({ found: null });
    const taken = await db.prepare("SELECT 1 FROM employer_links WHERE provider = ? AND board = ?").bind(found.ats, found.slug).first();
    try {
      const info = await boardInfo(found.ats, found.slug);
      return json({ found: { provider: found.ats, providerName: PROVIDERS[found.ats].name, board: found.slug, company: info.company, openJobs: info.openJobs, taken: !!taken } });
    } catch {
      return fail("board_not_found", 400);
    }
  }
  if (body.action) {
    const link = await db.prepare("SELECT * FROM employer_links WHERE id = ?").bind(String(body.id || "")).first();
    if (!link || (link.owner_id !== me.id && !isOwner(data))) return fail("not_found", 404);
    if (body.action === "approve" || body.action === "resume") {
      if (!isOwner(data)) return fail("owner_only", 403);
      await db.prepare("UPDATE employer_links SET status = 'approved', approved_at = COALESCE(approved_at, ?), last_error = '' WHERE id = ?").bind(now(), link.id).run();
    } else if (body.action === "pause") await db.prepare("UPDATE employer_links SET status = 'paused' WHERE id = ?").bind(link.id).run();
    else if (body.action === "key") {
      const key = cleanKey(body.key);
      if (key.length < 16 || key.length > 200 || /\s/.test(key)) return fail("invalid_key");
      if (!(await encryptionReady(env))) return fail("encryption_not_configured", 503);
      // A new key puts an approved connection back to work; others still wait for approval.
      await db.prepare("UPDATE employer_links SET key_sealed = ?, last_error = '', status = CASE WHEN approved_at IS NOT NULL THEN 'approved' ELSE status END WHERE id = ?").bind(await sealKey(env, key, link.id), link.id).run();
    } else return fail("unknown_action");
    return json({ ok: true });
  }
  // New connection.
  if (!(await encryptionReady(env))) return fail("encryption_not_configured", 503);
  if (!(await rateOk(db, "employer-link:" + me.id, 10, 86400))) return fail("rate_limited", 429);
  const provider = String(body.provider || ""),
    board = String(body.board || "").trim(),
    company = cleanText(body.company, 80),
    contact = cleanText(body.contact, 200),
    key = cleanKey(body.key);
  if (!PROVIDERS[provider]) return fail("unknown_provider");
  if (!okBoard(board)) return fail("invalid_board");
  if (company.length < 2) return fail("company_required");
  if (key.length < 16 || key.length > 200 || /\s/.test(key)) return fail("invalid_key");
  if (await db.prepare("SELECT 1 FROM employer_links WHERE provider = ? AND board = ?").bind(provider, board).first()) return fail("already_connected", 409);
  // The board must exist and be public; the key itself is checked by the first application.
  let jobs;
  try {
    jobs = await boardJobs({ id: "check", provider, board, company });
  } catch (e) {
    return fail(e.message === "not_found" ? "board_not_found" : "board_unreachable", 400);
  }
  const id = uid(),
    owner = isOwner(data),
    t = now();
  await db
    .prepare("INSERT INTO employer_links (id, owner_id, provider, board, company, contact, key_sealed, status, created_at, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, me.id, provider, board, company, contact, await sealKey(env, key, id), owner ? "approved" : "pending", t, owner ? t : null)
    .run();
  await logEvent(db, request, me.id, "employer_connected");
  return json({ ok: true, id, status: owner ? "approved" : "pending", openJobs: jobs.length });
}

export async function onRequestDelete({ request, env, data }) {
  const id = new URL(request.url).searchParams.get("id") || "",
    link = await env.DB.prepare("SELECT id, owner_id FROM employer_links WHERE id = ?").bind(id).first();
  if (!link || (link.owner_id !== data.user.id && !isOwner(data))) return fail("not_found", 404);
  await env.DB.prepare("DELETE FROM employer_links WHERE id = ?").bind(id).run();
  return json({ ok: true });
}

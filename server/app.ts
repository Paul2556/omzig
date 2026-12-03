import express from "express";
import multer from "multer";
import { z } from "zod";
import { levelFromXp } from "../shared/level.ts";
import { questionTypes } from "../shared/question.ts";
import { assertAiConfigured, generateQuestions, readAiConfig, type AiAction } from "./ai.ts";
import { checkAiAllowed, withAiAllowance, type AiCaller } from "./ai-limits.ts";
import { adminAuth, adminView, blockAi, resetAiLimit } from "./admin.ts";
import { answerQuestion, explainQuestion, overruleAnswer } from "./answers.ts";
import type { Db } from "./db.ts";
import { deckDetail, deleteDeck, insertDeck, deleteQuestion, flagQuestion, updateDeck, visibleDecks } from "./decks.ts";
import { acceptFriend, friendsView, leaderboard, removeFriend, requestFriend } from "./friends.ts";
import { HttpError, errorHandler, parseBody, route } from "./http.ts";
import { gatherMaterial } from "./ingest.ts";
import { lanAddresses } from "./lan.ts";
import { createLive, hostRoomSchema } from "./live.ts";
import { dueCount, reviewSession } from "./review.ts";
import { limitRequests, securityHeaders } from "./security.ts";
import {
  createProfile,
  findByRecoveryCode,
  loadProfile,
  nicknameSchema,
  profileView,
  renameProfile,
  requireProfile,
} from "./profiles.ts";

export type Env = Record<string, string | undefined>;

export type AppOptions = {
  db: Db;
  env: Env;
  now: () => Date;
};

export function createApp({ db, env, now }: AppOptions) {
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(express.json({ limit: "2mb" }));
  app.use("/api", loadProfile(db, now));

  const ai = readAiConfig(env);
  const admin = adminAuth(db, env.ADMIN_PASSWORD, now);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, ai: { configured: ai.apiKey !== "" } });
  });

  app.post(
    "/api/profiles",
    limitRequests(30, 60_000, now),
    route((req, res) => {
      const { nickname } = parseBody(z.object({ nickname: nicknameSchema }), req.body);
      const row = createProfile(db, nickname, now());
      res.status(201).json({ token: row.token, profile: profileView(row, now()) });
    }),
  );

  app.post(
    "/api/profiles/restore",
    limitRequests(10, 60_000, now),
    route((req, res) => {
      const { code } = parseBody(z.object({ code: z.string().max(128) }), req.body);
      const row = findByRecoveryCode(db, code);
      if (!row) throw new HttpError(404, "unknown_code", "No profile has that recovery code. Check it and try again.");
      res.json({ token: row.token, profile: profileView(row, now()) });
    }),
  );

  app.get(
    "/api/me",
    route((req, res) => {
      res.json(profileView(requireProfile(req), now()));
    }),
  );

  app.patch(
    "/api/me",
    route((req, res) => {
      const profile = requireProfile(req);
      const { nickname } = parseBody(z.object({ nickname: nicknameSchema }), req.body);
      res.json(profileView(renameProfile(db, profile.id, nickname), now()));
    }),
  );

  app.get(
    "/api/home",
    route((req, res) => {
      const profile = requireProfile(req);
      res.json({
        profile: profileView(profile, now()),
        level: levelFromXp(profile.xp),
        dueCount: dueCount(db, profile.id, now()),
        decks: visibleDecks(db, profile.id),
        leaderboard: leaderboard(db, profile.id, now()),
      });
    }),
  );

  const idParam = (raw: unknown) => {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "invalid_request", "Bad id");
    return id;
  };

  app.get(
    "/api/friends",
    route((req, res) => {
      res.json(friendsView(db, requireProfile(req).id, now()));
    }),
  );

  app.post(
    "/api/friends",
    route((req, res) => {
      const me = requireProfile(req);
      const { nickname } = parseBody(z.object({ nickname: z.string().min(1) }), req.body);
      const result = requestFriend(db, me.id, nickname, now());
      res.status(result.friends ? 200 : 201).json(result);
    }),
  );

  app.post(
    "/api/friends/:id/accept",
    route((req, res) => {
      acceptFriend(db, requireProfile(req).id, idParam(req.params.id));
      res.json({ ok: true });
    }),
  );

  app.delete(
    "/api/friends/:id",
    route((req, res) => {
      removeFriend(db, requireProfile(req).id, idParam(req.params.id));
      res.json({ ok: true });
    }),
  );

  const viewer = (req: express.Request) => ({ id: requireProfile(req).id, admin: admin.isAdmin(req) });

  const aiCaller = (req: express.Request): AiCaller => ({
    profileId: requireProfile(req).id,
    ip: req.socket.remoteAddress ?? "",
    admin: admin.isAdmin(req),
  });

  const live = createLive(db, now);

  app.post(
    "/api/rooms",
    route((req, res) => {
      res.status(201).json(live.hostRoom(viewer(req), parseBody(hostRoomSchema, req.body)));
    }),
  );

  app.get("/api/lan", (_req, res) => {
    res.json({ addresses: lanAddresses() });
  });

  app.get("/api/admin/status", (req, res) => {
    res.json({ available: admin.available, admin: admin.isAdmin(req) });
  });

  app.post(
    "/api/admin/login",
    route((req, res) => {
      const { password } = parseBody(z.object({ password: z.string().max(500) }), req.body);
      res.json(admin.login(password));
    }),
  );

  app.post("/api/admin/logout", (req, res) => {
    admin.logout(req);
    res.json({ ok: true });
  });

  app.get(
    "/api/admin",
    route((req, res) => {
      admin.requireAdmin(req);
      res.json(adminView(db, ai, now()));
    }),
  );

  app.post(
    "/api/admin/devices/:id/reset-ai",
    route((req, res) => {
      admin.requireAdmin(req);
      resetAiLimit(db, idParam(req.params.id), now());
      res.json({ ok: true });
    }),
  );

  app.post(
    "/api/admin/devices/:id/block-ai",
    route((req, res) => {
      admin.requireAdmin(req);
      const { blocked } = parseBody(z.object({ blocked: z.boolean() }), req.body);
      blockAi(db, idParam(req.params.id), blocked);
      res.json({ ok: true });
    }),
  );

  app.get(
    "/api/decks/:id",
    route((req, res) => {
      res.json(deckDetail(db, viewer(req), idParam(req.params.id)));
    }),
  );

  app.patch(
    "/api/decks/:id",
    route((req, res) => {
      const who = viewer(req);
      const id = idParam(req.params.id);
      const change = parseBody(
        z.object({
          title: z.string().trim().min(1).max(120).optional(),
          visibility: z.enum(["private", "friends", "everyone"]).optional(),
          sharedWith: z.array(z.number().int().positive()).max(200).optional(),
        }),
        req.body,
      );
      updateDeck(db, who, id, change);
      res.json(deckDetail(db, who, id));
    }),
  );

  app.delete(
    "/api/decks/:id",
    route((req, res) => {
      deleteDeck(db, viewer(req), idParam(req.params.id));
      res.json({ ok: true });
    }),
  );

  app.patch(
    "/api/questions/:id",
    route((req, res) => {
      const { flagged } = parseBody(z.object({ flagged: z.boolean() }), req.body);
      flagQuestion(db, viewer(req), idParam(req.params.id), flagged);
      res.json({ ok: true });
    }),
  );

  app.delete(
    "/api/questions/:id",
    route((req, res) => {
      deleteQuestion(db, viewer(req), idParam(req.params.id));
      res.json({ ok: true });
    }),
  );

  app.get(
    "/api/review",
    route((req, res) => {
      const deck = req.query.deck === undefined ? undefined : idParam(req.query.deck);
      res.json(reviewSession(db, requireProfile(req).id, now(), deck));
    }),
  );

  app.post(
    "/api/answers",
    route(async (req, res) => {
      const profile = requireProfile(req);
      const input = parseBody(
        z.object({
          questionId: z.number().int().positive(),
          mode: z.enum(["quiz", "review"]),
          answer: z.string().max(2000),
          selfGrade: z.boolean().optional(),
          inARow: z.number().int().min(0).max(10000),
        }),
        req.body,
      );
      res.json(await answerQuestion(db, profile, { ...input, asAdmin: admin.isAdmin(req) }, { config: ai, caller: aiCaller(req), now }));
    }),
  );

  app.post(
    "/api/answers/overrule",
    route((req, res) => {
      const input = parseBody(
        z.object({ questionId: z.number().int().positive(), answer: z.string().max(2000), inARow: z.number().int().min(0).max(10000) }),
        req.body,
      );
      res.json(overruleAnswer(db, requireProfile(req), { ...input, asAdmin: admin.isAdmin(req) }, now()));
    }),
  );

  app.post(
    "/api/explain",
    route(async (req, res) => {
      const input = parseBody(z.object({ questionId: z.number().int().positive(), answer: z.string().max(2000) }), req.body);
      res.json(await explainQuestion(db, viewer(req), input, { config: ai, caller: aiCaller(req), now }));
    }),
  );

  /** What this device may do with AI right now, so the UI can explain before anyone tries. */
  app.get(
    "/api/ai",
    route((req, res) => {
      const caller = aiCaller(req);
      const allowance = (action: AiAction) => {
        try {
          assertAiConfigured(ai);
          checkAiAllowed(db, ai, caller, action, now());
          return { ok: true };
        } catch (err) {
          const { code, message } = err as HttpError;
          return { ok: false, code, message };
        }
      };
      res.json({
        configured: ai.apiKey !== "",
        maxInputChars: ai.maxInputChars,
        generate: allowance("generate"),
        grade: allowance("grade"),
        explain: allowance("explain"),
      });
    }),
  );

  // Memory-backed uploads: cap total possible bytes as well as individual parts.
  const uploads = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 5, fields: 5, fieldSize: 5_000_000, parts: 10 },
  }).array("files", 5);
  let generating = 0;

  app.post(
    "/api/decks/generate",
    route(async (req, res) => {
      const caller = aiCaller(req);
      assertAiConfigured(ai);
      checkAiAllowed(db, ai, caller, "generate", now());
      if (generating >= 2) throw new HttpError(429, "import_busy", "Two imports are already running. Try again shortly.");
      generating++;
      try {
        await new Promise<void>((resolve, reject) =>
          uploads(req, res, (err: unknown) => {
            if (!err) return resolve();
            const code = (err as { code?: string }).code;
            if (code === "LIMIT_FILE_SIZE") reject(new HttpError(413, "file_too_big", "One file is over 10 MB. Split it up first."));
            else if (code === "LIMIT_FILE_COUNT" || code === "LIMIT_UNEXPECTED_FILE") reject(new HttpError(400, "too_many_files", "Upload at most 5 files at once."));
            else if (code === "LIMIT_FIELD_VALUE" || code === "LIMIT_FIELD_COUNT" || code === "LIMIT_PART_COUNT") reject(new HttpError(413, "upload_too_large", "Too many or oversized upload fields."));
            else reject(err);
          }),
        );
        const fields = parseBody(
          z.object({
            text: z.string().max(5_000_000).optional(),
            url: z.string().max(2000).optional(),
            title: z.string().trim().max(120).optional(),
            count: z.coerce.number().int().min(3).max(50).default(10),
            types: z.string().optional(),
          }),
          req.body ?? {},
        );
        const types = (fields.types ?? "").split(",").filter((t): t is (typeof questionTypes)[number] => (questionTypes as readonly string[]).includes(t));
        // Stop the AI call if the person leaves before it's done, so no deck appears behind their back.
        const left = new AbortController();
        res.on("close", () => {
          if (!res.writableFinished) left.abort();
        });
        const material = await gatherMaterial({ text: fields.text, url: fields.url, files: (req.files as Express.Multer.File[] | undefined) ?? [] }, ai.maxInputChars);
        const generated = await withAiAllowance(db, ai, caller, "generate", now, () =>
          generateQuestions({ config: ai, signal: left.signal }, { material: material.text, images: material.images, count: fields.count, types: types.length ? types : [...questionTypes] }),
        );
        const id = insertDeck(
          db,
          caller.profileId,
          { title: fields.title || generated.title || material.sourceLabel, sourceLabel: material.sourceLabel, visibility: "private", questions: generated.questions },
          now(),
        );
        res.status(201).json({ id });
      } finally {
        generating--;
      }
    }),
  );

  app.use("/api", (_req, _res, next) => next(new HttpError(404, "not_found", "No such API route")));
  app.use(errorHandler);
  return Object.assign(app, { live });
}

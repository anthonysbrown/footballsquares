import { Router } from 'express';
import { z } from 'zod';
import { claimSquares, listBoards, loadBoard } from '../boards.ts';
import { pool, tx } from '../db.ts';
import { isAdmin } from '../auth.ts';

export const cells = z.array(z.object({ row: z.int().min(0).max(9), col: z.int().min(0).max(9) }))
  .min(1, 'Pick at least one square.').max(100)
  .refine((xs) => new Set(xs.map((x) => x.row * 10 + x.col)).size === xs.length, 'The same square was sent twice.');
export const personName = z.string().transform((s) => s.replace(/[\p{C}\s]+/gu, ' ').trim())
  .pipe(z.string().min(1, 'Enter your name.').max(40, 'Keep the name under 40 characters.'));

export const publicRoutes = Router();

publicRoutes.get('/boards', async (_req, res) => {
  const { rows } = await pool.query("SELECT value FROM admin_settings WHERE key='site_name'");
  res.json({ siteName: rows[0]?.value ?? 'Football Squares', boards: await listBoards(pool, false) });
});

publicRoutes.get('/boards/:slug', async (req, res) => {
  res.json(await loadBoard(pool, { slug: req.params.slug }, await isAdmin(req)));
});

publicRoutes.post('/boards/:slug/claims', async (req, res) => {
  const body = z.object({ name: personName, squares: cells }).parse(req.body);
  await tx((c) => claimSquares(c, req.params.slug, body.name, body.squares));
  res.status(201).json(await loadBoard(pool, { slug: req.params.slug }));
});

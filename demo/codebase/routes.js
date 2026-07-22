const { Router } = require("express");
const store = require("./store");

const router = Router();
const PAGE_SIZE = 10;

// GET /links?page=1 — top-voted first, paginated.
router.get("/", (req, res) => {
  const page = Number(req.query.page) || 1;
  const sorted = [...store.all()].sort((a, b) => b.votes - a.votes);
  const start = page * PAGE_SIZE;
  res.json(sorted.slice(start, start + PAGE_SIZE));
});

// POST /links — add a link.
router.post("/", (req, res) => {
  const { url, title } = req.body || {};
  if (!url || !title) return res.status(400).json({ error: "url and title required" });
  const link = store.add(url, title);
  res.status(201).json(link);
});

// POST /links/:id/vote — upvote.
router.post("/:id/vote", (req, res) => {
  const link = store.vote(req.params.id);
  if (!link) return res.status(404).json({ error: "no such link" });
  res.json(link);
});

module.exports = router;

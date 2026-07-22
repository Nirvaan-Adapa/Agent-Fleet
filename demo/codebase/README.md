# Linkboard

A tiny link-sharing API: post links, upvote them, browse the top-voted list.

## Endpoints

| Method | Path | Does |
|--------|------|------|
| GET | /links?page=1 | paginated list, top-voted first |
| POST | /links | add a link `{ url, title }` |
| POST | /links/:id/vote | upvote a link |

## Run

```bash
node app.js   # listens on :4000
```

Links are persisted to `links-db.json` on every write.

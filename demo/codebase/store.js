const fs = require("fs");

const DB_FILE = "links-db.json";

let links = [];
try {
  links = JSON.parse(fs.readFileSync(DB_FILE, "utf-8"));
} catch {
  links = [];
}

let nextId = links.length + 1;

function persist() {
  fs.writeFile(DB_FILE, JSON.stringify(links), () => {});
}

function all() {
  return links;
}

function add(url, title) {
  const link = { id: String(nextId++), url, title, votes: 0 };
  links.push(link);
  persist();
  return link;
}

function vote(id) {
  const link = links.find((l) => l.id === id);
  if (!link) return null;
  link.votes += 1;
  persist();
  return link;
}

module.exports = { all, add, vote };

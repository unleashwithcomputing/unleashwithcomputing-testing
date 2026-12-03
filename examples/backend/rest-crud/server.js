const express = require("express");
const app = express();
app.use(express.json());

let nextId = 1;
const items = [];

app.get("/items", (req, res) => {
  res.json(items);
});

app.get("/items/:id", (req, res) => {
  const item = items.find((entry) => entry.id === Number(req.params.id));
  if (!item) {
    return res.status(404).json({ error: "Not found" });
  }
  res.json(item);
});

app.post("/items", (req, res) => {
  const item = { id: nextId++, name: req.body.name, price: req.body.price };
  items.push(item);
  res.status(201).json(item);
});

app.put("/items/:id", (req, res) => {
  const item = items.find((entry) => entry.id === Number(req.params.id));
  if (!item) {
    return res.status(404).json({ error: "Not found" });
  }
  Object.assign(item, req.body, { id: Number(req.params.id) });
  res.json(item);
});

app.delete("/items/:id", (req, res) => {
  const index = items.findIndex((entry) => entry.id === Number(req.params.id));
  if (index === -1) {
    return res.status(404).json({ error: "Not found" });
  }
  items.splice(index, 1);
  res.status(204).end();
});

app.listen(process.env.PORT, () => {
  console.log("CRUD server listening on port " + process.env.PORT);
});

const express = require("express");
const bcrypt = require("bcryptjs");
const { hashPassword } = require("./auth");

const app = express();
app.use(express.json());

const users = [];
const sessions = new Map();

app.post("/register", (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: "username and password are required" });
  }
  const hash = hashPassword(password);
  users.push({ username, hash });
  res.status(201).json({ message: "User created" });
});

app.post("/login", (req, res) => {
  const { username, password } = req.body;
  const user = users.find((entry) => entry.username === username);
  if (!user || !bcrypt.compareSync(password, user.hash)) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  const token = "token-" + username + "-" + Date.now();
  sessions.set(token, username);
  res.json({ token });
});

app.get("/profile", (req, res) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token || !sessions.has(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  res.json({ username: sessions.get(token) });
});

app.listen(process.env.PORT, () => {
  console.log("Auth server listening on port " + process.env.PORT);
});

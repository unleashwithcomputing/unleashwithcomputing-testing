const express = require("express");
const usersRouter = require("./users-router");
const { logRequests } = require("./middleware");

const app = express();
app.use(express.json());
app.use(logRequests);

app.get("/", (req, res) => {
  res.json({ message: "Hello, world!" });
});

app.use("/users", usersRouter);

app.listen(process.env.PORT, () => {
  console.log("Server listening on port " + process.env.PORT);
});

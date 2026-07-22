const express = require("express");
const routes = require("./routes");

const app = express();
app.use(express.json());
app.use("/links", routes);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Linkboard listening on :${PORT}`));

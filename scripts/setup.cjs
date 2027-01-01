const key = () => require("node:crypto").randomBytes(24).toString("hex");
const vars = [
  "JWT_SECRET",
  "DB_PASSWORD",
  "IRIS_PASSWORD",
  "ECHO_PASSWORD",
  "KEEPER_PASSWORD",
  "GRAFANA_PASSWORD",
];
require("node:fs").writeFileSync(
  ".env",
  vars.map((v) => v + "=" + key()).join("\n") + "\n",
  { flag: "wx", mode: 0o600 },
);
console.log("Local credentials created in .env");

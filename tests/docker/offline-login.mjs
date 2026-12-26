import { Client } from "discord.js";

// Stays "logged in" without a connection, as the real gateway socket would keep the process alive.
Client.prototype.login = async () => {
  setInterval(() => {}, 60_000);
};

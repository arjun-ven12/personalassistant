// Keep local benchmark runs isolated from the developer's private .env files.
process.loadEnvFile = () => {
  throw new Error("Environment loading disabled for isolated benchmark");
};

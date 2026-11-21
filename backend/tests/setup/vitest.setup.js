// Host-run integration tests do not need the Docker Redis service.
process.env.NODE_ENV = "test";
process.env.REDIS_URL = "";

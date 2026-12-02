// Host-run integration tests do not need the Docker Redis service.
process.env.NODE_ENV = "test";
process.env.REDIS_URL = "";
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27017/readybuy_test";
process.env.JWT_ACCESS_SECRET ??= "test-access-secret";
process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret";

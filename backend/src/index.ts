import { createServer } from 'http';
import app from './app';
import { env, validateAIConfiguration, validateProductionConfig } from './config/env';
import { connectDatabase } from './config/database';
import { initializeSocket } from './config/socket';
import { runSLAMonitorCheck } from './services/slaMonitorService';
import { getReferenceData } from './utils/refCache';

const httpServer = createServer(app);

// Initialize real-time Socket.IO
initializeSocket(httpServer);

async function startServer() {
  try {
    validateProductionConfig();
    validateAIConfiguration();
    // 1. Listen on configured port immediately so Vite proxy & reverse proxies connect without ECONNREFUSED
    httpServer.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        console.error(`❌ Port ${env.PORT} is already in use. Clean up orphaned processes or choose another port.`);
      } else {
        console.error('❌ HTTP Server error:', error);
      }
    });

    const aiStatusLabel =
      env.AI_PROVIDER === 'gemini' && env.GEMINI_API_KEY
        ? `Gemini (${env.GEMINI_MODEL})${env.AI_FALLBACK_ENABLED && env.GROQ_API_KEY ? ' + Groq' : ''}`
        : env.GROQ_API_KEY
        ? `Groq (${env.GROQ_VISION_MODEL})`
        : 'AI Unavailable (Manual Review)';

    httpServer.listen(env.PORT, () => {
      console.log(`
╔═══════════════════════════════════════════════════════════════╗
║                                                               ║
║   🏛️  CivicConnect — Municipal Resolution Platform (SIH-195) ║
║   📡  Server Port:      ${String(env.PORT).padEnd(38)}║
║   🌍  Environment:      ${env.NODE_ENV.padEnd(38)}║
║   ⚡  Real-time Engine: SOCKET.IO READY                       ║
║   🤖  AI Assistant:     ${aiStatusLabel.padEnd(38)}║
║                                                               ║
╚═══════════════════════════════════════════════════════════════╝
      `);
    });

    // 2. Connect MongoDB (Mongoose automatically buffers queries while connecting)
    await connectDatabase();

    // Pre-warm Ward & Department reference cache non-blockingly so first map/dashboard hits avoid cold fetch
    void getReferenceData().catch(() => {});

    // 3. Start SLA Background Monitor (every 10 minutes in dev / configurable)
    if (env.SLA_MONITOR_ENABLED) {
      console.log('⏰ Initializing SLA Monitoring Service...');
      // Defer initial check slightly so boot-time dashboard requests don't contend with SLA writes
      const bootTimer = setTimeout(() => {
        runSLAMonitorCheck().catch((err) => console.warn('SLA boot check warning:', err.message));
      }, 15_000);
      bootTimer.unref();

      // Periodic check
      const intervalMs = Math.max(1, env.SLA_MONITOR_INTERVAL_MINUTES) * 60 * 1000;
      const periodicTimer = setInterval(() => {
        runSLAMonitorCheck().catch((err) => console.warn('SLA periodic monitor error:', err.message));
      }, intervalMs);
      periodicTimer.unref();
    }

    // Graceful shutdown on process reload / signals
    const gracefulShutdown = () => {
      httpServer.close(() => {
        process.exit(0);
      });
    };
    process.once('SIGINT', gracefulShutdown);
    process.once('SIGTERM', gracefulShutdown);
  } catch (error) {
    console.error('❌ Failed to start CivicConnect API server:', error);
    process.exit(1);
  }
}

startServer();

export { httpServer };

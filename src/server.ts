import 'dotenv/config';
import { buildApp } from './app.js';
import { connectDB, disconnectDB } from './db.js';
import { runEnterpriseMonitoringSweep } from './enterprise.monitoring.routes.js';

const port = Number(process.env.PORT || 4000);

async function startServer() {
  try {
    await connectDB();

    const server = buildApp().listen(port, () => {
      console.log(`Toll API listening on :${port}`);
    });

    // Enterprise device monitoring: heartbeat, printer and sync alerts.
    const monitoringSweep = () => {
      void runEnterpriseMonitoringSweep().catch(error => {
        console.error('Enterprise monitoring sweep failed:', error);
      });
    };
    monitoringSweep();
    const enterpriseMonitoringTimer = setInterval(monitoringSweep, 30_000);

    const shutdown = async () => {
      clearInterval(enterpriseMonitoringTimer);
      console.log('Shutting down Toll API...');
      server.close(async () => {
        await disconnectDB();
        process.exit(0);
      });
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error('Server startup failed:', error);
    process.exit(1);
  }
}

startServer();

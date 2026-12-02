import morgan from 'morgan';
import config from '../config/env.js';

export default morgan(config.logLevel, { skip: () => config.nodeEnv === 'test' });

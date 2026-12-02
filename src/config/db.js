import mongoose from 'mongoose';

mongoose.set('strictQuery', true);
mongoose.set('autoIndex', true);

export async function connectDB(uri) {
  await mongoose.connect(uri);
}

export async function disconnectDB() {
  await mongoose.disconnect();
}

# Tracking Deployment Guide

## Render Backend
- Root Directory: `functions`
- Build Command: `npm install && npm run build`
- Start Command: `npm start`
- Health Check Path: `/api/health`
- Required Env Vars: `FIREBASE_SERVICE_ACCOUNT_JSON`, `FIRESTORE_DATABASE_ID=suryatravels`, `CORS_ORIGINS=https://suryatravels.web.app`, `BOOTSTRAP_ADMIN_EMAILS`, `TRAIN_TRACKING_PROVIDER`

## Firebase Hosting Frontend
- `.env.production`: `VITE_API_BASE_URL=https://surya-travels.onrender.com`
- `firebase.json`: CSP `connect-src` allows `https://surya-travels.onrender.com` and `wss://surya-travels.onrender.com`.
- Deploy: `npm run build && npx firebase deploy --only hosting:suryatravels --project surya-4f39a`

## Important Firestore Database Note
The app uses named Firestore database `suryatravels`. Ensure that database exists in Firebase Console → Firestore before deploying `firestore.rules` and `firestore.indexes.json`.


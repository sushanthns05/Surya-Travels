import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

// Unit tests never talk to Firebase: the SDK instances are replaced with inert stand-ins.
vi.mock("@/firebase/config", () => ({ app: {}, auth: {}, db: {}, functions: {}, DATABASE_ID: "test", FUNCTIONS_REGION: "asia-south1", USE_EMULATORS: false, firebaseConfig: {} }));

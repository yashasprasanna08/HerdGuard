/** Authentication service adapter.
 * All credential validation, hashing, and session tokens stay strictly server-side.
 */

import { apiRequest } from "./apiClient.js";

export const authService = {
  me() {
    return apiRequest("/api/auth/me");
  },
  login(email, password) {
    return apiRequest("/api/auth/login", { method: "POST", body: { email, password } });
  },
  register({ name, email, password, role }) {
    return apiRequest("/api/auth/register", { method: "POST", body: { name, email, password, role } });
  },
  demoLogin(role) {
    return apiRequest("/api/auth/demo-login", { method: "POST", body: { role } });
  },
  logout() {
    return apiRequest("/api/auth/logout", { method: "POST" });
  },
  forgotPassword(email) {
    return apiRequest("/api/auth/forgot-password", { method: "POST", body: { email } });
  },
  resetPassword({ email, code, newPassword }) {
    return apiRequest("/api/auth/reset-password", { method: "POST", body: { email, code, newPassword } });
  },
};

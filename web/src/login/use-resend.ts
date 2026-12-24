import { ref } from "vue";
import { api, ApiError } from "../api/client.ts";
import { refocus } from "../components/refocus.ts";
import { useAuthStore } from "../stores/auth.ts";
import { useProvidersStore } from "../stores/providers.ts";
import { useToastStore } from "../stores/toast.ts";

/** "Send again": asks for a new verification mail and says how it went. */
export function useResend() {
  const auth = useAuthStore();
  const toast = useToastStore();
  const providers = useProvidersStore();
  const sending = ref(false);

  async function resend(event: Event): Promise<void> {
    if (sending.value) return;
    const button = event.currentTarget;
    sending.value = true;
    try {
      await api.resendVerification();
      toast.announce(`Mail sent to ${auth.user?.email}`);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      if (status === 401) return;
      if (status === 429) toast.announce("You can send 3 mails an hour. Try again later.", "error");
      else if (status === 502) {
        const instead = providers.providers.length > 0 ? " Log in with Google or GitHub instead." : "";
        toast.announce(`The mail could not be sent to this address.${instead}`, "error");
      } else toast.announce("Could not ask for the mail. Please try again.", "error");
    } finally {
      sending.value = false;
      if (button instanceof Element) void refocus(button);
    }
  }

  return { sending, resend };
}

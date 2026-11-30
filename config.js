// Configuração do site.
// Enquanto SUPABASE_URL estiver vazio, o site roda em "modo demonstração":
// tudo fica só neste navegador e dá pra simular amigos entrando e votando.

export const CONFIG = {
  // Ex.: "https://xxxxxxxx.supabase.co"
  SUPABASE_URL: "https://nsjbdeukkusotoazibom.supabase.co",
  // Só a chave "publishable" (sb_publishable_...). NUNCA a chave secreta.
  SUPABASE_KEY: "sb_publishable_Da0rl1ydarWk3J9CU2Ligg_VYtMjqNG",

  // Endereço que aparece no card de compartilhar (sem https://).
  // Vazio = usa o endereço onde o site está aberto.
  ENDERECO_PUBLICO: "",
};

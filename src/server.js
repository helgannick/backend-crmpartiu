import 'dotenv/config';
import app from './app.js';
import { getClientsByCity, getTopSources } from './controllers/dashboardController.js';
import { birthOutlierYears } from './utils/birthDate.js';

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`API rodando na porta ${PORT}`);
  warmDashboardCache();
});

// O cache dos indicadores fica em memória e some a cada reinício (deploy, sleep do Render).
// Pré-carrega as varreduras pesadas (~30–60 s cada com 313 mil clientes) logo ao ligar, para
// o primeiro usuário não pagar por elas. Em sequência, para não disputar CPU/memória do plano
// gratuito. Somente leitura; falha só gera log.
async function warmDashboardCache() {
  for (const [label, fn] of [
    ['anos de nascimento inválidos', birthOutlierYears],
    ['clientes por cidade', getClientsByCity],
    ['origens', getTopSources],
  ]) {
    const started = Date.now();
    try {
      await fn();
      console.log(`🔥 [cache] ${label} pré-carregado em ${Math.round((Date.now() - started) / 1000)} s`);
    } catch (err) {
      console.error(`[cache] falha ao pré-carregar ${label}:`, err.message);
    }
  }
}

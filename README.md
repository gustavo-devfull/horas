# Banco de horas

App web para controlar horas trabalhadas por dia e por mês e gerar o relatório do banco de horas.

Abra `index.html` no navegador. Não precisa de instalação nem de servidor.

## Dados na nuvem (Supabase)

Ao abrir, o app pede login com e-mail e senha. Com uma conta, os dados ficam no Supabase e aparecem em qualquer aparelho. A tela de login mostra só "Entrar": criar conta, recuperar senha e usar sem conta ficam ocultos (as contas são criadas pelo painel do Supabase).

- No primeiro login de uma conta vazia, os dados que estão no aparelho (inclusive os da planilha) são enviados para a nuvem. Se a conta já tiver dados, a versão da nuvem é a que vale.
- Cada alteração é salva no navegador e enviada ao Supabase logo em seguida. O indicador no topo mostra "Salvo na nuvem", "Salvando…" ou "Sem conexão". Alterações feitas offline são enviadas quando a conexão volta.
- Ao voltar para o app, ele busca o que mudou em outros aparelhos.
- A conexão fica em `config.js` (URL do projeto e chave publicável). A chave publicável pode ficar no navegador: cada tabela tem RLS e cada usuário só lê e grava as próprias linhas.

Tabelas (schema `public`): `bh_settings` (nome, empresa, contrato, horário padrão), `bh_days` (marcações, horas extras e ausências de cada dia; colunas `extra` e `absence`, migrações `03_extra_hours.sql` e `04_absences.sql`), `bh_months` (total manual e horas contratadas do mês) e `bh_openings` (saldo inicial de cada ano).

O cadastro exige confirmar o e-mail. O link de confirmação leva para a "Site URL" configurada no Supabase (Authentication → URL Configuration). Coloque ali o endereço onde o app estiver publicado.

A biblioteca `supabase-js` (v2.119.2) fica em `vendor/`.

## Telas

- **Dia**: quatro marcações (entrada, saída para almoço, volta e saída), o botão "Registrar agora", o tipo do dia (trabalho, feriado, férias, atestado, folga compensatória) e uma observação. Mostra quanto você trabalhou e o saldo do dia em relação à jornada.
- **Dia** também tem **Ausências** e **Horas extras**: adicione quantos períodos quiser, cada um com início e fim (ex.: ausência das 14:00 às 15:00). Ausências descontam e horas extras somam ao trabalhado do dia; as duas aparecem na lista do mês, no relatório e no `.csv`.
- Em sábados, domingos e outros dias de folga do horário padrão, a seção **Horas extras** aparece no topo da tela Dia. Tudo o que for lançado nesses dias entra no banco.
- **Dia** também tem o botão "Preencher com o horário padrão", que copia o horário configurado para aquele dia da semana.
- **Mês**: horas trabalhadas, contratadas, diferença, banco acumulado e o total de horas extras e de ausências do mês, com a lista de todos os dias. Dá para ajustar as horas contratadas do mês ou lançar um total manual, para meses controlados fora do app.
  - **Selecionar**: marque vários dias (ou use "Dias de trabalho", "Todos", "Sem marcações") e aplique o horário padrão de cada dia ou horários personalizados de uma vez. Também dá para apagar as marcações dos dias selecionados.
- **Ano**: o gráfico da evolução do saldo (passe o mouse ou toque num mês para ver o saldo até ali) e a tabela mês a mês, no mesmo formato da planilha.
- **Relatório**: anual ou mensal, com resumo, gráfico, tabela, marcações diárias e campos de assinatura. Pode ser impresso ou salvo em PDF, e exportado em `.csv` (abre no Excel ou no Google Planilhas).

## Instalar como app (PWA)

- **iPhone (Safari):** toque em Compartilhar e depois em **Adicionar à Tela de Início**. Notificações com o app fechado exigem iOS 16.4 ou mais recente e o app instalado.
- **Android (Chrome):** menu ⋮ e depois **Instalar app**.
- **Computador (Chrome/Edge):** ícone de instalar na barra de endereço.

O app abre sem internet; as alterações feitas offline vão para a nuvem quando a conexão volta.

## Alarmes

Em Ajustes, ligue **Lembrar de registrar** e escolha quais marcações (entrada, almoço, volta, saída) devem tocar. No horário padrão de cada uma, se ela ainda não foi registrada:

- **Com o app aberto:** abre a janela de alarme com som e vibração, com os botões "Registrar agora", "Registrar no horário padrão", "Adiar 5 min" e "Dispensar".
- **Com o app fechado:** chega uma notificação. "Registrar agora" grava o horário do toque; tocar na notificação abre o alarme no app. Precisa estar logado e ter tocado em **Ativar notificações neste aparelho**.

O alarme não toca em dias de folga do horário padrão nem em dias marcados como feriado, férias, atestado ou folga compensatória.

Como funciona: a cada minuto o `pg_cron` do Supabase chama a Edge Function `alarm-push` (`supabase/functions/alarm-push`), que vê quem tem uma marcação vencida (até 15 minutos de atraso) e envia o push com Web Push (VAPID). As chaves VAPID são geradas pela própria função e ficam em `bh_server_keys`, tabela que só o servidor lê. As migrações estão em `supabase/migrations`.

## Horário padrão

Em Ajustes, cada dia da semana tem seu próprio horário (entrada, almoço, volta e saída) e pode ser marcado como folga. Exemplo: segunda a quinta das 08:00 às 17:00 e sexta até 16:00. O botão "Copiar para terça a sexta" replica o horário de segunda.

A duração desse horário é a jornada esperada do dia: ela define o saldo diário, o esperado no mês em andamento e as horas creditadas em feriados, férias e atestados.

## Regras de cálculo

- Diferença do mês = horas trabalhadas − horas contratadas (padrão de 160h00, ajustável em Ajustes ou por mês).
- Total acumulado = acumulado do mês anterior + diferença.
- No mês em andamento, a comparação é com o esperado até hoje: a soma da jornada de cada dia de trabalho até hoje.
- Meses futuros entram como contrato cumprido (diferença 0h00) e aparecem em cinza.
- Feriado, férias e atestado contam a jornada daquele dia como cumprida. Folga compensatória desconta do banco.
- O saldo inicial do ano pode ser digitado ou vir automaticamente do saldo final do ano anterior.

Os dados de janeiro a novembro de 2026 e o saldo de 15h30 vindo de 2025 já vêm carregados a partir da planilha original.

## Backup

Em Ajustes (ícone de engrenagem) você pode fazer backup em `.json`, restaurá-lo em outro aparelho ou apagar todos os dados.

## Fonte

O app usa a fonte [Blinker](https://fonts.google.com/specimen/Blinker), de Juergen Huber, distribuída sob a SIL Open Font License 1.1. Os arquivos ficam na pasta `fonts/`, então ela funciona mesmo sem internet.

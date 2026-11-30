# Banco de horas

App web para controlar horas trabalhadas por dia e por mês e gerar o relatório do banco de horas.

Abra `index.html` no navegador. Não precisa de instalação nem de servidor. Os dados ficam salvos no próprio navegador (localStorage).

## Telas

- **Dia**: quatro marcações (entrada, saída para almoço, volta e saída), o botão "Registrar agora", o tipo do dia (trabalho, feriado, férias, atestado, folga compensatória) e uma observação. Mostra quanto você trabalhou e o saldo do dia em relação à jornada.
- **Mês**: horas trabalhadas, contratadas, diferença e banco acumulado, com a lista de todos os dias. Dá para ajustar as horas contratadas do mês ou lançar um total manual, para meses controlados fora do app.
- **Ano**: o gráfico da evolução do saldo (passe o mouse ou toque num mês para ver o saldo até ali) e a tabela mês a mês, no mesmo formato da planilha.
- **Relatório**: anual ou mensal, com resumo, gráfico, tabela, marcações diárias e campos de assinatura. Pode ser impresso ou salvo em PDF, e exportado em `.csv` (abre no Excel ou no Google Planilhas).

## Regras de cálculo

- Diferença do mês = horas trabalhadas − horas contratadas (padrão de 160h00, ajustável em Ajustes ou por mês).
- Total acumulado = acumulado do mês anterior + diferença.
- No mês em andamento, a comparação é com o esperado até hoje: dias úteis × jornada diária.
- Meses futuros entram como contrato cumprido (diferença 0h00) e aparecem em cinza.
- Feriado, férias e atestado contam como uma jornada diária cumprida. Folga compensatória desconta do banco.
- O saldo inicial do ano pode ser digitado ou vir automaticamente do saldo final do ano anterior.

Os dados de janeiro a novembro de 2026 e o saldo de 15h30 vindo de 2025 já vêm carregados a partir da planilha original.

## Backup

Em Ajustes (ícone de engrenagem) você pode fazer backup em `.json`, restaurá-lo em outro aparelho ou apagar todos os dados.

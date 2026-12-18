# Termão

Jogo de palavras no estilo Termo, com palavras de 6 a 8 letras.

- **Diário**: Solo, Duplo e Quarteto, uma partida de cada por dia. Nenhuma palavra se repete até a lista daquele tamanho acabar.
- **Livre**: partidas ilimitadas, com tamanho escolhido ou sorteado.
- Dicionário próprio em `data/`:
  - `respostas.json`: palavras que podem ser a resposta (6, 7 e 8 letras), revisadas à mão.
  - `validas.json`: palavras aceitas como chute.

Para tirar uma palavra das respostas, apague-a de `data/respostas.json`. Para aceitar um chute novo, adicione em `data/validas.json`.

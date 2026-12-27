# Roadmap

Ordered by how much each step adds. Each needs data that Essential does not provide.

| Step | Needs | What it unlocks |
|---|---|---|
| **1. Collect evidence** | Nothing new | Run the research strategy for 2 to 3 months and record results by model, session and score. Do this before buying data |
| **2. Real footprint** | TradingView Premium or Ultimate | `request.footprint()` replaces the delta estimate with classified volume at price. The engine only needs `f_flow` swapped. Absorption becomes observable |
| **3. Options context** | A GEX/DEX provider with futures-converted levels | Today you type in the flip and walls. A small service could post them daily to a journal page for copy and paste. Pine cannot fetch them itself |
| **4. Real order book** | Rithmic, CQG, dxFeed or Databento, plus a program outside TradingView | Model 05: resting size, refills, withdrawals, sweeps through the book |
| **5. External engine** | Step 4 plus a small server | The same rules on exchange-timestamped trades, all contracts at once, with Discord and mobile delivery and years of history |
| **6. Fitted weights** | 500 or more recorded signals | Test whether 90s outperform 80s. If not, reweight on in-sample data and confirm out of sample |

## Improvements that fit the current version

- A journal link: send confirmed signals to the Blackline House journal by webhook, so "taken or skipped" is recorded beside the result.
- A weekly review of which contradiction warnings appeared before losses. If one stands out, it has earned a place in the score.

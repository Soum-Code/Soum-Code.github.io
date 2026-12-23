# soum-code.github.io

[![The portfolio's first screen: a glowing stone wheel with one broken red spoke, in a courtyard at night](preview.jpg)](https://soum-code.github.io/)

**[Open the site](https://soum-code.github.io/)**

I build LLM agent systems, then check where they fail. Every project on the site is a small experiment you can run, and the 3D shape behind it shows the result. Red marks what failed or was flagged.

| Shape | What you can do | Where the data comes from |
|---|---|---|
| Chain of steps | Find the step where an agent went wrong | A synthetic test run from [AgentTrace](https://github.com/Soum-Code/agenttrace) |
| 17 signals | Switch on one more signal and watch the false alarms | The ablation in [AgentPulse](https://github.com/Soum-Code/agentpulse) |
| Leaning tower | Pick a checker and see which false steps it catches | The verifier comparison in [CAR](https://github.com/Soum-Code/CAR) |
| A file | Crash a tool at three moments and see what the retry does | Recorded crashes from [Halfway](https://github.com/Soum-Code/halfway) |

The wheel on the first and last screen is after the ones at Konark. It starts with one broken spoke and ends whole.

## How it is made

Plain HTML, CSS and WebGL2 with no libraries and no build step. Up to 42,000 particles, lighting, wet-floor reflections and bloom are all in [`script.js`](script.js).

The panels, menu and buttons are liquid glass, drawn inside the 3D scene. The shader reads where each one sits on the page, bends the light at its edges and lets droplets merge as they slide.

The page is normal HTML first, so all the text still shows without WebGL or JavaScript. It respects the reduced-motion setting, and it times the GPU and lowers its resolution on slow machines.

## Run it

```
python -m http.server 5180
```

Then open http://127.0.0.1:5180/.

Built with [Claude Code](https://claude.com/claude-code).

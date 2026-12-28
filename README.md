# soum-code.github.io

[![The portfolio's first screen: a town at night seen from above, laid out like a wheel, with one avenue glowing red](preview.jpg)](https://soum-code.github.io/)

**[Open the site](https://soum-code.github.io/)**

I build LLM agent systems, then check where they fail. Each of the six main projects on the site is a small experiment you can run, and the 3D shape behind it takes after the project's name and shows the result. Red marks what failed or was flagged.

| Shape | What you can do | Where the data comes from |
|---|---|---|
| A target | Kill an agent right after an action and see what happens twice | The scripted runs in [Killpoint](https://github.com/Soum-Code/killpoint/blob/main/docs/results.md#result-1-scripted-decisions) |
| A padlock | Shrink what a caller may see and watch search results go missing | The recall table in [RBAC-RAG](https://github.com/Soum-Code/RBAC-RAG#results) |
| A torn file | Crash a tool at three moments and see what the retry does | Recorded crashes from [Halfway](https://github.com/Soum-Code/halfway) |
| A gate | Change how a model is served and see PASS, FAIL or UNDECIDED | Recorded SQuAD runs from [UpgradeGate](https://github.com/Soum-Code/upgradegate/blob/main/results/benchmark.md) |
| A heart of 17 lines | Switch on one more signal and watch the false alarms | The ablation in [AgentPulse](https://github.com/Soum-Code/agentpulse) |
| Leaning tower | Pick a checker and see which false steps it catches | The verifier comparison in [CAR](https://github.com/Soum-Code/CAR) |

Smaller projects, including the team project AgentTrace, are listed under More.

The setting is a town at night, laid out like a wheel: eight avenues for spokes, and a square for each project. One avenue has no power. As you scroll, a small light, the agent, leaves the middle and visits every square, and the camera flies with it. On the last screen it comes home down the dead avenue and the lights come back on behind it. Apart from that avenue, red only ever means that something failed.

## How it is made

Plain HTML, CSS and WebGL2 with no libraries and no build step. Up to 60,000 particles, the town, wet-street reflections and bloom are all in [`script.js`](script.js).

The panels, menu and buttons are liquid glass, drawn inside the 3D scene. The shader reads where each one sits on the page, bends the light at its edges and lets droplets merge as they slide.

The page is normal HTML first, so all the text still shows without WebGL or JavaScript. It respects the reduced-motion setting, and it times the GPU and lowers its resolution on slow machines.

## Run it

```
python -m http.server 5180
```

Then open http://127.0.0.1:5180/.

Built with [Claude Code](https://claude.com/claude-code).

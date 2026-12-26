# Tree List playground

From the repository root, run

```sh
npm run demo
```

Open http://127.0.0.1:4173. The command builds the package, type-checks the demo and starts a local esbuild server. Restart it after changing library source so the package is rebuilt.

The two panels have independent Core instances. Switch selection modes or reset a panel to restore its initial state. Expand **Shared archive** for a successful delayed load. **Remote reports** fails on its first request and succeeds on Retry. Theme controls apply to both panels, with System following the browser preference.

The demo imports only `tree-list`, `tree-list/ui` and `tree-list/ui/style.css`. It uses local mock data and makes no external API requests.

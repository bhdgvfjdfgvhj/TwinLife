# Contributing to TwinLife

Thanks for considering a contribution! TwinLife is an early-stage prototype;
small, focused changes and clear descriptions help keep it welcoming and easy
to review.

## Before you start

- Read the [Code of Conduct](CODE_OF_CONDUCT.md).
- Search existing issues and pull requests before starting substantial work.
- For major changes, open an issue first to agree on scope.
- Never include real health data, private keys, Firebase service-account files,
  or other secrets in a commit.

## Development workflow

1. Fork the repository on GitHub and clone your fork.
2. Create a branch from `main`. Use a descriptive prefix:

   ```text
   feat/add-dashboard-filter
   fix/mobile-navigation
   docs/clarify-local-setup
   ```

3. Set up Python and run the app using the instructions in the
   [README](README.md).
4. Make a focused change. Keep API behavior, accessibility, and the clearly
   fictional nature of demo health data in mind.
5. Check the Python syntax and run the app locally:

   ```bash
   python -m compileall main.py firebase_setup.py
   python main.py
   ```

   Confirm the dashboard at `http://127.0.0.1:8000`, the API at
   `http://127.0.0.1:8000/api/dashboard`, and the health check at
   `http://127.0.0.1:8000/health`. If you change frontend JavaScript and have
   Node.js installed, you can also run `node --check frontend/app.js`.
6. Commit your changes with a concise message, then push the branch to your
   fork.
7. Open a pull request against `main`. Explain the problem, your approach, and
   how you verified the change. Link related issues and include screenshots for
   user-interface changes when practical.

## Style and review expectations

- Python: use type hints, descriptive names, and short docstrings for public
  functions. Follow the surrounding code style.
- Frontend: use semantic HTML, accessible names and states, responsive CSS, and
  plain JavaScript unless a new dependency is justified.
- Keep changes narrowly scoped and update relevant documentation.
- Do not add real health data or claim that a preview is a working medical,
  AI, wearable, or emergency service.
- Be responsive to review feedback and keep each pull request focused.

If anything in this guide is unclear, open an issue or ask in your pull request.

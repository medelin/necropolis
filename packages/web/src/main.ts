// SPDX-License-Identifier: AGPL-3.0-only
import '../styles/tokens.css';
import '../styles/fonts.css';
import '../styles/base.css';
import '../styles/scene.css';
import '../styles/layout.css';
import '../styles/shipslog.css';
import '../styles/explainer.css';
import '../styles/report.css';
import '../styles/a11y.css';
import '../styles/motion.css';
import { mountApp } from './app';

const root = document.getElementById('app');
if (root) mountApp(root);

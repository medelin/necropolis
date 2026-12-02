// SPDX-License-Identifier: AGPL-3.0-only
import '../styles/tokens.css';
import '../styles/fonts.css';
import '../styles/base.css';
import '../styles/scene.css';
import '../styles/layout.css';
import '../styles/shipslog.css';
import { mountApp } from './app';

const root = document.getElementById('app');
if (root) mountApp(root);

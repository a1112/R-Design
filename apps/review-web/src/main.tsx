import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TeamWorkspace } from '../../workbench-web/src/team/TeamWorkspace';
import './base.css';

createRoot(document.getElementById('root')!).render(<StrictMode><TeamWorkspace /></StrictMode>);

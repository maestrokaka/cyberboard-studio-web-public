import React from 'react';
import { Route, Routes } from 'react-router-dom';

import NotFound from './pages/NotFound/NotFound';
import StudioPage from './pages/studio/StudioPage';

const RoutesComponent = () => {
  return (
    <Routes>
      <Route index element={<StudioPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

export default RoutesComponent;

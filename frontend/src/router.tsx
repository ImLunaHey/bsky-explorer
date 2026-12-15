import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router'
import App from './App'

const root = createRootRoute({ component: App })
const home = createRoute({
  getParentRoute: () => root,
  path: '/',
  component: () => null,
})
const system = createRoute({
  getParentRoute: () => root,
  path: '/system',
  component: () => null,
})
const retired = createRoute({
  getParentRoute: () => root,
  path: '$',
  beforeLoad: () => {
    throw redirect({ to: '/', replace: true })
  },
})
export const router = createRouter({
  routeTree: root.addChildren([home, system, retired]),
})
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

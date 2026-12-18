import {registerRootComponent} from 'expo';

import App from './src/app/App';
import {installFirebasePush} from './src/infrastructure/push/firebaseBootstrap';

// FCM push on Android and iOS when this build has Firebase config; otherwise a no-op (inbox and
// live updates keep working over REST and the socket). Must run before the root component so
// background messages have a handler.
installFirebasePush();

registerRootComponent(App);

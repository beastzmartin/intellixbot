export interface NetInfoState {
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
}

type Listener = (state: NetInfoState) => void;

const currentState = (): NetInfoState => ({
  isConnected: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isInternetReachable: typeof navigator !== 'undefined' ? navigator.onLine : true,
});

const NetInfo = {
  async fetch(): Promise<NetInfoState> {
    return currentState();
  },
  addEventListener(listener: Listener): () => void {
    const handler = (): void => listener(currentState());
    window.addEventListener('online', handler);
    window.addEventListener('offline', handler);
    return () => {
      window.removeEventListener('online', handler);
      window.removeEventListener('offline', handler);
    };
  },
};

export const addEventListener = NetInfo.addEventListener;
export const fetch = NetInfo.fetch;
export default NetInfo;
